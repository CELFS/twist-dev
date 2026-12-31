import { lastFetch, projectCounts, type Checkout, type GitSummary } from './git/changes.mjs';
import { watch, type FSWatcher } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { servicePort, webPort } from '@twist/core';
import type { Candidate, Project, ProjectAction, ReviewAction, ServiceSample } from '@twist/types';
import { createPreviews } from './previews.ts';
import { windows, openTarget } from './platform.ts';
import { root } from './control.ts';
import { accessDenied, choose, digest, environments, identity, importer, manifest, ProjectError, registered, run } from './directories.ts';
import type { createTerminals } from './terminals.ts';
import { availablePort, listening, processes } from './processes.ts';
import { sameGroupOrder, type Entry, type ProjectStore } from './project-store.ts';
import { copyEnvironment, environmentSource, verifyInstall } from './setup.ts';

type ManagedAction = Exclude<ProjectAction, ReviewAction | { action: 'openHomepage' }>;
type Family = string | number;
type Tree = Awaited<ReturnType<typeof registered>>[number];

export function createProjects(store: ProjectStore, broadcast: (samples?: ServiceSample[]) => void,
  terminals: ReturnType<typeof createTerminals>, pick = choose, observed = () => true) {
  const picker = importer(pick);
  const helpers = new Set<AbortController>();
  function launchPreview(file: string, args: string[], timeout?: number) {
    const controller = new AbortController();
    helpers.add(controller);
    return run(file, args, { signal: controller.signal, timeout }).finally(() => helpers.delete(controller));
  }
  const runner = processes(schedule, terminals);
  const stopping = new Map<string, Promise<void>>();
  const watches = new Map<string, FSWatcher>();
  const changedRefs = new Set<Family>();
  const writing = new Map<Family, number>();
  let checkouts = new Map<string, Tree>();
  const familyOf = (p: Pick<Entry, 'path' | 'parent' | 'id'>) => checkouts.get(p.path)?.common ?? p.parent ?? p.id;
  const gitWrites = new Map<Family, { id: number; progress?: Project['gitProgress'] }>();
  const reads = new Map<number, number>();
  let sequence = 0;
  const sources = new Map<number, string>();
  let snapshot: Project[] = [];
  let closing = false;
  let timer: NodeJS.Timeout | undefined;
  let queue = Promise.resolve();
  let scanning = false;
  let rescan = false;
  let sampling = false;
  const pendingCounts = new Set<number>();
  let counting: Promise<void> | undefined;

  function serial<T>(action: () => Promise<T>) {
    const job = queue.then(async () => {
      if (closing) throw new ProjectError('busy');
      return action();
    });
    queue = job.then(() => {}, () => {});
    return job;
  }

  function schedule() {
    if (timer || closing) return;
    timer = setTimeout(() => {
      timer = undefined;
      refresh();
    }, 120);
  }
  function refresh() {
    if (closing) return;
    if (scanning) {
      rescan = true;
      return;
    }
    scanning = true;
    void serial(scan).catch(() => {}).finally(() => {
      scanning = false;
      if (rescan) schedule();
      rescan = false;
    });
  }

  function publish(next: Project[]) {
    if (!closing && JSON.stringify(next) !== JSON.stringify(snapshot)) {
      const ids = new Set(next.map(p => p.id));
      for (const id of reads.keys()) if (!ids.has(id)) reads.delete(id);
      terminals.retain(ids);
      previews.retain(ids);
      snapshot = next;
      broadcast();
    }
  }

  // A panel read and the background counts feed the same row. Ignore superseded reads.
  function beginRead(project: Project) {
    const token = ++sequence;
    return (p: Project, counts?: GitSummary) => {
      if (token < (reads.get(p.id) ?? 0) || p.version !== project.version || gitWrites.has(familyOf(p))) return p;
      reads.set(p.id, token);
      if (counts && p.branch !== counts.branch) {
        schedule();
        return { ...p, changeCounts: undefined, tracking: undefined, unpublished: undefined };
      }
      return { ...p, commit: counts?.commit ?? p.commit, changeCounts: counts?.changeCounts,
        tracking: counts?.tracking, unpublished: counts?.unpublished };
    };
  }

  // Both clients share these counts. Slow repositories must not block service operations.
  function refreshCounts(ids: number[]) {
    for (const id of ids) pendingCounts.add(id);
    if (counting || closing || !observed() || !pendingCounts.size) return;
    counting = readCounts().catch(() => {}).finally(() => { counting = undefined; });
  }

  async function readCounts() {
    while (!closing && observed() && pendingCounts.size) {
      const batch = [...pendingCounts].slice(0, 3);
      const entries = new Map(store.entries().map(e => [e.id, e]));
      const results = new Map<number, (p: Project) => Project>();
      await Promise.all(batch.map(async id => {
        pendingCounts.delete(id);
        const project = snapshot.find(p => p.id === id);
        if (!project || (!project.branch && !project.commit) || project.state === 'missing') return;
        const entry = entries.get(id);
        if (!entry || gitWrites.has(familyOf(project))) return;
        const apply = beginRead(project);
        const key = await identity(entry.path).catch(() => null);
        const tree = checkouts.get(entry.path);
        const counts = tree && key === entry.identity.split('/')[0] ? await projectCounts(entry.path, tree.key, id).catch(() => undefined) : undefined;
        results.set(id, p => apply(p, counts));
      }));
      await serial(async () => {
        publish(snapshot.map(p => {
          const result = results.get(p.id);
          return result && !pendingCounts.has(p.id) ? result(p) : p;
        }));
      });
    }
  }

  // Sampling ports and resident memory does not require another Git or package scan.
  async function sample() {
    const entries = new Map(store.entries().map(e => [e.id, e]));
    const next = [...snapshot];
    const changes: ServiceSample[] = [];
    for (let i = 0; i < next.length && !closing; i += 3) {
      await Promise.all(next.slice(i, i + 3).map(async (project, n) => {
        const entry = entries.get(project.id);
        if (!entry || !entry.port || project.state === 'missing') return;
        if (await identity(entry.path).catch(() => '') !== entry.identity.split('/')[0]) {
          schedule();
          return;
        }
        const status = await runner.status(entry);
        const managed = runner.active(entry.id);
        if (managed === project.managed && status.state === project.state && status.pid === project.pid &&
          status.memory === project.memory && status.url === project.url && status.task === project.task) return;
        const update = { id: entry.id, managed, pid: undefined, memory: undefined, url: undefined, task: undefined, ...status };
        changes.push(update);
        next[i + n] = { ...project, ...update };
      }));
    }
    if (changes.length && !closing) {
      snapshot = next;
      broadcast(changes);
    }
  }

  function syncWatches(paths: Set<string>, repositories: Map<string, Family>) {
    for (const [path, watcher] of watches) {
      if (!paths.has(path)) {
        watcher.close();
        watches.delete(path);
      }
    }
    for (const path of paths) {
      if (watches.has(path)) continue;
      try {
        const family = repositories.get(path);
        const refs = !!family && basename(path) === 'refs';
        const watcher = watch(path, { persistent: false, recursive: refs }, (_event, name) => {
          if (family && (refs || !name || ['refs', 'packed-refs', 'config'].includes(name))) {
            if (!gitWrites.has(family)) changedRefs.add(family);
            schedule();
            return;
          }
          if (!name || /^\.env($|[.-])/i.test(name) || ['.git', 'HEAD', 'worktrees', 'refs', 'index', 'package.json', 'node_modules', '.env.local', 'pnpm-lock.yaml'].includes(name)) schedule();
        });
        watcher.on('error', () => { watcher.close(); watches.delete(path); });
        watches.set(path, watcher);
      } catch {
        // The periodic scan also covers directories without file notifications.
      }
    }
  }

  async function prepare(folder: Candidate, taken: Set<number>, parent: number | null = null, tree?: Tree) {
    const { name, path } = folder;
    const key = await identity(path);
    await picker.verify(folder, key);
    const info = await manifest(path);
    return {
      path, name, parent, identity: tree ? key + '/' + tree.key : key,
      port: info.automatic ? await availablePort(parent !== null, taken) : null,
      manager: info.manager, script: '', signature: info.signature,
    };
  }

  async function scan() {
    const entries = store.entries();
    const roots = entries.filter(e => !e.parent);
    const paths = new Set(roots.map(e => e.path));
    const data = new Map<string, Tree>();
    const valid = new Set<number>();
    const denied = new Set<number>();
    const watchPaths = new Set<string>();
    const repositories = new Map<string, Family>();
    const taken = new Set(entries.map(e => e.port ?? 0));
    for (const root of roots) {
      if (closing) return;
      const key = await identity(root.path).catch(error => {
        if (accessDenied(error)) denied.add(root.id);
      });
      if (key !== root.identity) continue;
      valid.add(root.id);
      watchPaths.add(root.path);
      const unverified = new Set<string>();
      const trees = await registered(root.path, unverified).catch(() => null);
      if (!trees) continue;
      const own = trees.find(t => t.path === root.path);
      if (!own) continue;
      data.set(root.path, own);
      watchPaths.add(own.common);
      const refs = join(own.common, 'refs');
      watchPaths.add(refs);
      repositories.set(own.common, own.common);
      repositories.set(refs, own.common);
      watchPaths.add(own.gitDir);
      const children = entries.filter(e => e.parent === root.id);
      for (const child of children) {
        const current = trees.find(t => t.path === child.path);
        const key = current && await identity(child.path).catch(() => null);
        // A transient read error must not destroy a registered tree's port or settings.
        if (unverified.has(child.path) || (current && (!key || child.identity === key + '/' + current.key))) continue;
        if (!runner.active(child.id)) store.remove(child.id);
      }
      for (const tree of trees) {
        if (paths.has(tree.path)) continue;
        paths.add(tree.path);
        const current = store.entries().find(e => e.path === tree.path);
        if (current && current.parent !== root.id) continue;
        const key = await identity(tree.path).catch(() => null);
        if (!key || (current && current.identity !== key + '/' + tree.key)) continue;
        if (!current) {
          const folder = { name: basename(tree.path), path: tree.path, duplicate: false };
          store.add([await prepare(folder, taken, root.id, tree)]);
        }
        data.set(tree.path, tree);
        watchPaths.add(tree.path);
        watchPaths.add(tree.gitDir);
      }
    }
    const rows = store.entries();
    const next: Project[] = [];
    const previous = new Map(snapshot.map(p => [p.id, p]));
    const recount: number[] = [];
    sources.clear();
    for (const entry of rows) {
      if (closing) return;
      const { id, name, path, parent, port, manager, script, category: group } = entry;
      const repo = data.get(path);
      const owner = rows.find(e => e.id === parent);
      const live = owner ? valid.has(owner.id) && !!repo : valid.has(id);
      const info = live ? await manifest(path) : null;
      const automatic = !!info?.automatic && !script;
      const readIssue: Project['readIssue'] = denied.has(id) || info?.denied ? 'projectAccessDenied' :
        info?.packageState === 'scanFailed' ? 'projectReadFailed' :
        port && info?.packageState === 'fileAbsent' ? 'projectPackageMissing' :
        port && info?.packageState === 'badPackage' ? 'projectPackageInvalid' : undefined;
      const desktop = join(homedir(), 'Desktop');
      const desktopAccessDenied = readIssue === 'projectAccessDenied' && process.platform === 'darwin' &&
        (path === desktop || path.startsWith(desktop + sep));
      const changed = !!port && !readIssue && (script ? info?.signature !== entry.signature || !info?.names.includes(script) : !automatic);
      const source = owner && automatic && data.get(owner.path)?.gitDir === join(owner.path, '.git')
        ? await environmentSource(owner.path, path).catch(() => '') : '';
      if (source) sources.set(id, source);
      const status = live ? await runner.status(entry) : { state: 'missing' as const };
      const version = digest([entry.identity, name, group, entry.mainReminder, port, manager, script, info?.signature,
        info?.installVersion, repo?.branch, repo?.key, repo?.root, source, ...(readIssue ? [readIssue] : [])]);
      const prior = previous.get(id);
      const same = repo && prior?.version === version && prior.commit === repo.commit;
      if (repo && !same) {
        reads.set(id, ++sequence);
        recount.push(id);
      }
      next.push({
        id, name, path, parent, port, manager, script, group, version, focused: !!entry.focused,
        mainReminder: !!entry.mainReminder, automatic: !!info?.automatic, changed, readIssue, desktopAccessDenied,
        changeCounts: same ? prior.changeCounts : undefined,
        tracking: same ? prior.tracking : undefined,
        unpublished: same ? prior.unpublished : undefined,
        git: repo?.git,
        fetchedAt: repo && !repo.git.scoped ? await lastFetch(repo) : undefined,
        scripts: info?.names ?? [], branch: repo?.branch ?? '', commit: repo?.commit ?? '',
        needsInstall: !!info?.needsInstall && automatic, installVersion: parent && automatic ? info?.installVersion ?? '' : '',
        homepage: info?.homepage, packageVersion: info?.packageVersion, packageState: info?.packageState, envFiles: live ? await environments(path) : undefined,
        canCopyEnv: !!source, pid: undefined, memory: undefined, url: undefined, task: undefined,
        ...status, managed: runner.active(id),
      });
    }
    if (closing) return;
    checkouts = data;
    syncWatches(watchPaths, repositories);
    for (const p of next) if (changedRefs.has(familyOf(p))) recount.push(p.id);
    changedRefs.clear();
    publish(next);
    refreshCounts(recount);
  }

  async function verify(entry: Entry, project?: Project) {
    const key = await identity(entry.path);
    if (entry.parent) {
      const root = store.entries().find(e => e.id === entry.parent);
      if (!root || await identity(root.path) !== root.identity) throw new ProjectError('outdated');
      const tree = (await registered(root.path)).find(t => t.path === entry.path);
      if (!tree || (project && tree.branch !== project.branch) || entry.identity !== key + '/' + tree.key) throw new ProjectError('outdated');
    } else if (key !== entry.identity) throw new ProjectError('outdated');
    if (closing) throw new ProjectError('busy');
  }

  async function apply(action: Exclude<ManagedAction, { action: 'choose' | 'revealCandidate' | 'focus' | 'orderFocus' }>, current = () => true) {
    if (action.action === 'organize') {
      if (!store.organize(action.before, action.groups)) throw new ProjectError('outdated');
      return;
    }
    const entries = store.entries();
    if (action.action === 'import') {
      const folders = picker.take(action.token, action.indexes);
      const taken = new Set(entries.map(e => e.port ?? 0));
      const additions = [];
      const seen = new Set(entries.map(e => e.identity.split('/')[0]));
      for (const folder of folders) {
        const record = await prepare(folder, taken);
        if (seen.has(record.identity) || entries.some(e => e.path === record.path)) throw new ProjectError('duplicate');
        seen.add(record.identity);
        additions.push(record);
      }
      store.add(additions, action.group?.trim());
      return;
    }
    const id = action.id;
    const entry = entries.find(e => e.id === id);
    const project = snapshot.find(p => p.id === id);
    if (!entry || !project || ('version' in action && project.version !== action.version)) throw new ProjectError('outdated');
    if (action.action === 'stop') {
      // Only installs lack an interactive service PTY. Never stop a newer service using a stale project row.
      if (!runner.installing(id)) throw new ProjectError('outdated');
      previews.cancel(id);
      return runner.stop(id);
    }
    if (action.action === 'move') {
      const ids = entries.filter(e => !e.parent && e.id !== id).map(e => e.id);
      const target = ids.indexOf(action.target);
      if (entry.parent || target < 0) throw new ProjectError('outdated');
      ids.splice(target + Number(action.after), 0, id);
      return store.reorder(ids);
    }
    if (writing.has(familyOf(entry))) throw new ProjectError('repositoryBusy');
    if (action.action === 'remove') {
      if (entry.parent || entries.some(e => (e.id === id || e.parent === id) && runner.active(e.id))) throw new ProjectError('busy');
      return store.remove(id);
    }
    if (project.state === 'missing') throw new ProjectError('unavailable');
    await verify(entry, project);
    if (action.action === 'reveal') {
      await openTarget(entry.path);
      return;
    }
    if (action.action === 'open') {
      const { url } = await runner.status(entry);
      if (!url || url !== project.url) throw new ProjectError('outdated');
      await openTarget(url);
      return;
    }
    if (action.action === 'restart') {
      if (!runner.owns(id, action.session) || project.state !== 'running' || project.readIssue || project.changed || project.needsInstall) {
        throw new ProjectError('outdated');
      }
      await runner.stop(id, true);
    }
    if (runner.active(id)) throw new ProjectError('busy');
    const info = await manifest(entry.path);
    if (action.action === 'save') {
      const { port, manager, script } = action;
      if (!action.name.trim() || (port && (script ? !info.names.includes(script) : !info.automatic))) throw new ProjectError('invalidSettings');
      if (port && (port === servicePort || port === webPort || entries.some(e => e.port === port && e.id !== id) ||
        (port !== entry.port && await listening(port)))) throw new ProjectError('portBusy');
      store.save({ ...entry, mainReminder: Number(action.mainReminder), name: action.name.trim(), category: entry.parent ? '' : action.group?.trim() ?? entry.category,
        port, manager, script: port ? script : '', signature: info.signature });
      return;
    }
    if (project.state === 'external') throw new ProjectError('busy');
    if (action.action === 'syncEnv') {
      const owner = entries.find(e => e.id === entry.parent);
      if (!owner || !project.canCopyEnv) throw new ProjectError('outdated');
      return copyEnvironment(owner.path, entry.path, sources.get(id) ?? '', () => verify(entry, project));
    }
    if (action.action === 'install') {
      if (!project.installVersion || info.installVersion !== project.installVersion) throw new ProjectError('outdated');
      await verifyInstall(entry.path, project.installVersion);
      await verify(entry, project);
      if ((await manifest(entry.path)).installVersion !== project.installVersion) throw new ProjectError('outdated');
      runner.start(entry, true);
      return;
    }
    if (action.action !== 'start' && action.action !== 'restart') throw new ProjectError('outdated');
    if (!entry.port || project.readIssue || project.changed || project.needsInstall || (entry.script ?
      info.signature !== entry.signature || !info.names.includes(entry.script) : !info.automatic)) throw new ProjectError('invalidSettings');
    if ((await runner.status(entry)).state === 'external' || await listening(entry.port)) throw new ProjectError('portBusy');
    await verify(entry, project);
    if ((await manifest(entry.path)).signature !== info.signature) throw new ProjectError('outdated');
    if (current()) runner.start(entry, false);
  }

  const previews = createPreviews(() => snapshot, broadcast, (target, path, first, current, mode) => serial(async () => {
    if (!current()) return true;
    const entry = store.entries().find(e => e.id === target.id);
    const project = snapshot.find(p => p.id === target.id);
    if (!entry || !project || project.version !== target.version) throw new ProjectError('outdated');
    await verify(entry, project);
    const status = await runner.status(entry);
    if (!current()) return true;
    if (status.url) {
      if (path) {
        const url = new URL(path, status.url);
        if (url.origin !== new URL(status.url).origin) throw new ProjectError('invalidPreview');
        await verify(entry, project);
        if (current() && windows) {
          const controller = new AbortController();
          helpers.add(controller);
          return { opened: openTarget(url.href, { background: mode !== 'previewForeground', signal: controller.signal,
            timeout: mode === 'previewBackground' ? 10000 : undefined }).finally(() => helpers.delete(controller)) };
        }
        if (current() && mode === 'previewBackground') {
          const helper = join(root, 'apps/server/dist/prebuilds', 'darwin-' + process.arch, 'preview-helper');
          // Start under the project lock, but wait for browser activation outside it.
          return { opened: launchPreview(helper, [url.href], 10000) };
        }
        if (current()) await launchPreview('/usr/bin/open', mode === 'previewForeground' ? [url.href] : ['-g', url.href]);
      }
      return true;
    }
    if (status.state === 'starting') return false;
    if (status.state === 'occupied') throw new ProjectError('portBusy');
    if (!first || project.url || project.managed) throw new ProjectError('previewExited');
    await apply({ action: 'start', ...target }, current);
    return false;
  }).then(async result => {
    if (typeof result === 'boolean') return result;
    await result.opened;
    return true;
  }), id => serial(async () => {
    const entry = store.entries().find(p => p.id === id);
    if (!entry || !runner.active(id)) return;
    const { state } = await runner.status(entry);
    if (state !== 'installing' && state !== 'stopping') await runner.stop(id);
  }));

  const interval = setInterval(() => {
    if (observed() && snapshot.length) {
      refresh();
      refreshCounts(snapshot.map(p => p.id));
    }
  }, 12000).unref();
  const probe = setInterval(() => {
    if (!observed() || sampling || scanning || !snapshot.some(p => p.port)) return;
    sampling = true;
    void serial(sample).catch(() => {}).finally(() => { sampling = false; });
  }, 2000).unref();
  refresh();
  const known = () => new Set(store.entries().flatMap(e => [e.path, e.identity.split('/')[0]!]));
  return {
    snapshot: () => gitWrites.size ? snapshot.map(p => {
      const write = gitWrites.get(familyOf(p));
      return write ? { ...p, gitBusy: true, gitProgress: p.id === write.id ? write.progress : undefined } : p;
    }) : snapshot,
    busy: () => runner.busy() || writing.size > 0 || previews.read().some(task => task.state !== 'failed'),
    previews,
    writing: () => writing.size > 0 || runner.installingAny(),
    pendingWork() {
      const tasks: { id: number; state: 'queued' | 'starting' | 'stopping' | 'installing' | 'pendingWrite' | 'serviceStopping' }[] = [];
      for (const id of runner.retiringProjects()) tasks.push({ id, state: 'serviceStopping' });
      for (const { id, state } of previews.read()) if (state !== 'failed') tasks.push({ id, state });
      for (const p of snapshot) {
        if (runner.installing(p.id)) tasks.push({ id: p.id, state: 'installing' });
      }
      for (const id of writing.values()) tasks.push({ id, state: 'pendingWrite' });
      return tasks;
    },
    async drain(restart?: () => boolean) {
      previews.cancelAll();
      for (const controller of helpers) controller.abort();
      if (restart) {
        // Drain any preview step already inside the project lock before retiring its PTY.
        await queue;
        if (!restart() || writing.size || runner.installingAny()) throw new ProjectError('busy');
      }
      await terminals.drain(async () => {
        if (restart) await terminals.force();
        await runner.drain();
      });
    },
    stopService(id: number, session: string, expected?: { clients: number; joins: number }, allowed?: () => boolean) {
      const key = id + '/' + session;
      const existing = stopping.get(key);
      if (existing) {
        if (expected) throw new ProjectError('busy');
        return existing;
      }
      const result = serial(async () => {
        const { info } = terminals.get(session);
        if (!runner.owns(id, session) || (allowed && !allowed()) || expected && (info.joins !== expected.joins || info.clients !== expected.clients)) {
          throw new ProjectError('outdated');
        }
        previews.cancel(id);
        try { await runner.stop(id, false, !!expected); }
        finally { await scan(); }
      }).finally(() => stopping.delete(key));
      stopping.set(key, result);
      return result;
    },
    async verifyTerminal(id: number) {
      const entry = store.entries().find(e => e.id === id);
      if (!entry) throw new ProjectError('unavailable');
      await verify(entry);
    },
    async access<T>(id: number, write: boolean | 'git', task: (checkout: Checkout) => Promise<T>, progress?: Project['gitProgress']) {
      const entry = store.entries().find(e => e.id === id);
      const project = snapshot.find(p => p.id === id);
      if (!entry || !project || project.state === 'missing') throw new ProjectError('unavailable');
      const family = familyOf(entry);
      const tree = checkouts.get(entry.path);
      if (write === 'git' && (!tree || tree.git.scoped)) throw new ProjectError('gitRootRequired');
      const checkout = {
        id, path: entry.path, version: project.version, git: tree?.git, gitKey: tree?.key,
        beginRead() {
          const apply = beginRead(project);
          return (counts: GitSummary) => serial(async () => {
            publish(snapshot.map(p => p.id === id ? apply(p, counts) : p));
          });
        },
        async verify() {
          await verify(entry, project);
          if (!store.entries().some(e => e.id === id && e.identity === entry.identity)) throw new ProjectError('outdated');
        },
      };
      if (!write) return task(checkout);
      // Reserve the repository alongside project setup, without queuing unrelated work behind a network request.
      await serial(async () => {
        if (writing.has(family) || snapshot.some(p => familyOf(p) === family && p.state === 'installing')) {
          throw new ProjectError('repositoryBusy');
        }
        await checkout.verify();
        writing.set(family, id);
        if (write === 'git') {
          gitWrites.set(family, { id, progress });
          for (const p of snapshot) if (familyOf(p) === family) reads.set(p.id, ++sequence);
          broadcast();
        }
      });
      try { return await task(checkout); }
      finally {
        if (progress?.action === 'switchBranch' || progress?.action === 'createBranch' ||
          progress?.action === 'renameBranch' || progress?.action === 'deleteBranch') await serial(scan).catch(schedule);
        writing.delete(family);
        if (gitWrites.delete(family)) broadcast();
        schedule();
      }
    },
    refresh,
    refreshCounts,
    selectDropped: (paths: unknown) => picker.selectDropped(paths, known()),
    async execute(action: ManagedAction) {
      if (action.action === 'choose') return picker.select(action.source, known());
      if (action.action === 'revealCandidate') {
        const path = await picker.directory(action.token, action.index);
        if (windows) await openTarget(path);
        else await run('/usr/bin/open', ['-a', 'Finder', path]);
        return null;
      }
      if (action.action === 'orderFocus') return serial(async () => {
        if (!store.orderFocus(action.before, action.ids)) throw new ProjectError('outdated');
        broadcast();
        return null;
      });
      if (action.action === 'focus') return serial(async () => {
        if (!snapshot.some(p => p.id === action.id)) throw new ProjectError('outdated');
        store.focus(action.id, action.focused);
        snapshot = snapshot.map(p => p.id === action.id ? { ...p, focused: action.focused } : p);
        broadcast();
        return null;
      });
      if (action.action === 'restart' && !runner.owns(action.id, action.session)) throw new ProjectError('outdated');
      if ('id' in action && action.action !== 'stop' && action.action !== 'reveal' && action.action !== 'open' && action.action !== 'move') {
        previews.cancel(action.id);
      }
      await serial(async () => {
        // Disclosure changes only group metadata. The broadcast reads it directly from SQLite.
        if (action.action === 'organize' && sameGroupOrder(action.before, action.groups)) {
          try { await apply(action); }
          finally { broadcast(); }
          return;
        }
        if (action.action !== 'stop' && action.action !== 'move') await scan();
        try { await apply(action); }
        finally {
          await scan();
          if (action.action === 'organize') broadcast();
        }
      });
      return null;
    },
    async close() {
      closing = true;
      previews.close();
      for (const controller of helpers) controller.abort();
      clearInterval(interval);
      clearInterval(probe);
      clearTimeout(timer);
      for (const watcher of watches.values()) watcher.close();
      watches.clear();
      pendingCounts.clear();
      changedRefs.clear();
      await Promise.all([queue, counting]);
      await runner.close();
    },
  };
}
