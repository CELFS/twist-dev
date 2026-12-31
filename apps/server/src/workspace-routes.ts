import { gitStreams } from './git/operation.ts';
import { gitDiagnostic } from './git/diagnostic.ts';
import { constants } from 'node:buffer';
import { lstatSync, watch, type FSWatcher } from 'node:fs';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { routes } from '@twist/core';
import type { FileMutation, FileRequest } from '@twist/types';
import { ProjectError } from './directories.ts';
import { searchFiles } from './search.ts';
import { searchInWorker } from './search-dispatch.ts';
import { asset, htmlPreviews } from './html-preview.ts';
import { changeFile, inspectEntry } from './file-actions.ts';
import { projectFiles } from './files.ts';
import { dependencyTypes } from './dependency-types.ts';
import { projectLint } from './project-lint.ts';
import { ChangeError, projectChanges, clearDiffPages } from './git/changes.mjs';
import type { branchGuard } from './branch-guard.ts';
import type { createProjects } from './projects.ts';

type Body = Record<string, string>;
const destination = ['path', 'to', 'version', 'projectVersion'];
const actions = {
  locate: ['path'],
  readScript: ['path', 'version'], readDeclaration: ['path', 'version'], lint: ['path', 'text', 'consent'],
  create: ['path', 'projectVersion'], copy: destination, move: destination, inspect: ['path'], reveal: ['path'],
  previewHtml: ['path'], markdownImage: ['path'], list: ['path'], read: ['path', 'version'], save: ['path', 'version', 'text'],
};

export function workspaceRoutes(app: FastifyInstance, registry: () => ReturnType<typeof createProjects>, notify: (id: number) => void,
  branches: ReturnType<typeof branchGuard>) {
  const previews = htmlPreviews();
  const streams = gitStreams();
  const lint = projectLint();
  const reads = new Set<AbortController>();
  function abortReads() {
    for (const controller of reads) controller.abort();
  }
  const watches = new Map<string, { watcher: FSWatcher; expires: number; inode: bigint }>();
  const pending = new Map<number, NodeJS.Timeout>();
  function invalidate(id: number) {
    if (!pending.has(id)) pending.set(id, setTimeout(() => {
      pending.delete(id);
      notify(id);
    }, 140));
  }
  // Visible panels renew short leases. Multiple clients share the same directory and index watches.
  function observe(id: number, dir: string, recursive = false) {
    const key = JSON.stringify([id, dir, recursive]);
    const lease = watches.get(key);
    const expires = Date.now() + 25000;
    try {
      // A replacement directory at the same path needs a fresh inode watch.
      const stat = lstatSync(dir, { bigint: true });
      if (!stat.isDirectory()) return;
      const inode = stat.ino;
      if (lease?.inode === inode) { lease.expires = expires; return; }
      if (lease) { lease.watcher.close(); watches.delete(key); }
      const watcher = watch(dir, { persistent: false, recursive }, (_, name) => {
        if (name && /(^|\/)(node_modules|\.next|dist|\.git)(\/|$)/.test(name)) return;
        invalidate(id);
      });
      watcher.on('error', () => {
        watcher.close();
        if (watches.get(key)?.watcher === watcher) watches.delete(key);
      });
      watches.set(key, { watcher, expires, inode });
    } catch {
      // Clients also revalidate versions periodically if the platform cannot watch this directory.
    }
  }
  const cleanup = setInterval(() => {
    for (const [key, lease] of watches) if (lease.expires <= Date.now()) {
      lease.watcher.close();
      watches.delete(key);
    }
  }, 10000).unref();
  app.addHook('onClose', async () => {
    abortReads();
    clearDiffPages();
    await previews.close();
    clearInterval(cleanup);
    for (const timer of pending.values()) clearTimeout(timer);
    for (const lease of watches.values()) lease.watcher.close();
    watches.clear();
    pending.clear();
  });
  for (const route of [routes.git, routes.files, routes.search]) {
    const git = route === routes.git;
    app.post<{ Body: Body }>(route, {
      bodyLimit: route === routes.search ? 9 * 1024 * 1024 : constants.MAX_STRING_LENGTH,
      onRequest: async (request, reply) => {
        if (!request.headers.origin || request.headers['x-twist-dev'] !== '1') return reply.code(403).send();
      },
      schema: { body: { type: 'object', required: ['id', 'action'], additionalProperties: { type: 'string' } } },
    }, async (request, reply) => {
      const { id: raw, ...data } = request.body;
      const id = Number(raw);
      const { action } = data;
      if (!Number.isSafeInteger(id) || String(id) !== raw || id < 1 || !action) return reply.code(400).send();
      if (git && action === 'cancelGit') {
        if (!data.token || !streams.cancel(id, data.token)) return reply.code(409).send();
        return reply.code(204).send();
      }
      if (route === routes.search) {
        const { query, recent, options } = data;
        if ((options !== undefined && options.length > 4 * 1024 * 1024) ||
          Object.keys(data).length !== (options === undefined ? 3 : 4) || typeof query !== 'string' || query.length > 200 ||
          typeof recent !== 'string' || recent.length > 16384 ||
          (action !== 'names' && action !== 'contents') || (action === 'contents' && !query.length)) return reply.code(400).send();
        const controller = new AbortController();
        reads.add(controller);
        reply.raw.once('close', () => controller.abort());
        reply.header('Cache-Control', 'no-store');
        try {
          const paths: unknown = JSON.parse(recent);
          if (!Array.isArray(paths) || paths.length > 10 || !paths.every(p => typeof p === 'string')) return reply.code(400).send();
          return await registry().access(id, false, project =>
            options !== undefined || action === 'contents'
              ? searchInWorker(project, action, query, options, controller.signal)
              : searchFiles(project, action, query, paths, controller.signal));
        } catch (error) {
          return reply.code(409).send({ error: error instanceof ProjectError ? error.message : 'searchFailed' });
        } finally { reads.delete(controller); }
      }
      if (!git) {
        if (!Object.hasOwn(actions, action)) return reply.code(400).send();
        const keys = actions[action as keyof typeof actions];
        if (Object.keys(data).length !== keys.length + 1 || keys.some(k => !Object.hasOwn(data, k))) return reply.code(400).send();
      }
      const mutate = !git && (action === 'create' || action === 'move' || action === 'copy');
      const write = git ? !['viewChanges', 'viewConflict', 'viewGitHub', 'viewUndo', 'viewGraph', 'viewBranches', 'viewDiff', 'viewHistory', 'viewHistoryRefs',
        'viewFileHistory', 'viewLineBlame', 'viewHistoryFiles', 'viewHistoryDiff', 'viewHistorySource'].includes(action) : mutate || action === 'save';
      const remote = git && data.remote && (action === 'fetchRemote' || action === 'pullBranch' || action === 'pullRebase' ||
        action === 'pushBranch' || action === 'publishBranch') ?
        { action, remote: data.remote } as const : undefined;
      const controller = new AbortController();
      if (!write) {
        reads.add(controller);
        reply.raw.once('close', () => controller.abort());
      }
      const stream = git && write && request.headers.accept === 'application/x-ndjson' ?
        streams.open(id, controller) : undefined;
      if (stream) reply.header('Cache-Control', 'no-store').type('application/x-ndjson').send(stream.body);
      try {
        const changes = (...args: Parameters<typeof projectChanges>) =>
          stream ? stream.run(() => projectChanges(...args)) : projectChanges(...args);
        const result = await registry().access(id, git && write ? 'git' : write, async project => {
          if (git && ['continueRebase', 'abortRebase', 'switchBranch', 'renameBranch', 'deleteBranch', 'createBranch', 'mergeBranch', 'stashChanges', 'pullBranch', 'pullRebase', 'undoCommit', 'revertCommit'].includes(action)) {
            if ((action === 'switchBranch' || action === 'renameBranch' || action === 'deleteBranch') && project.version !== data.projectVersion) throw new ProjectError('outdated');
            return branches.run(id, check => changes({ ...project, check }, { ...data, id: raw }, controller.signal));
          }
          if (git && (action === 'saveConflict' || action === 'stageConflict' || action === 'restoreFile' || action === 'restoreGroup')) {
            return changes({ ...project, guardRestore: (paths, work) => branches.run(id, work, paths) },
              { ...data, id: raw }, controller.signal);
          }
          if (git) return changes(project, { ...data, id: raw }, controller.signal, repo => {
            observe(id, project.path, process.platform === 'darwin' || process.platform === 'win32');
            observe(id, repo.gitDir);
            if (repo.common !== repo.gitDir) observe(id, repo.common);
          });
          // Analysis reads must not acquire a directory watch for every file in the search results.
          if (action === 'readScript') {
            if (!/\.(?:json|[cm]?[jt]sx?)$/i.test(data.path!)) throw new ProjectError('protectedFile');
            reply.header('Cache-Control', 'no-store');
            return projectFiles(project, { action: 'read', path: data.path!, version: data.version! }, controller.signal);
          }
          if (action === 'lint' || action === 'readDeclaration') {
            reply.header('Cache-Control', 'no-store');
            return action === 'lint' ? lint(project, data.path!, data.text!, data.consent!, controller.signal)
              : dependencyTypes(project, data.path!, data.version!, controller.signal);
          }
          if (action === 'markdownImage') {
            const image = await asset(project, null, data.path!);
            return { src: 'data:' + image.type + ';base64,' + image.data.toString('base64') };
          }
          if (action === 'previewHtml') return previews.launch(project, data.path!);
          if (mutate) return changeFile(project, data as FileMutation, (paths, work) => branches.run(id, work, paths));
          if (action === 'inspect' || action === 'reveal') return inspectEntry(project, data.path!, action === 'reveal');
          const result = await projectFiles(project, data as FileRequest, controller.signal);
          if (!write && action !== 'locate') {
            const path = join(project.path, data.path!);
            observe(id, action === 'list' ? path : dirname(path));
          }
          return result;
        }, git && (action === 'commitStaged' || action === 'undoCommit' || action === 'switchBranch' || action === 'publishGitHub' ||
          action === 'renameBranch' || action === 'deleteBranch' || action === 'createBranch' || action === 'mergeBranch' || action === 'stashChanges') ? { action } : remote);
        if (!stream) return result;
        stream.finish({ result });
        return reply;
      } catch (error) {
        if (!git && action === 'locate' && ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
          return { directory: null };
        }
        if (!git && ['read', 'readScript', 'readDeclaration', 'inspect', 'reveal'].includes(action) && (error as NodeJS.ErrnoException).code === 'ENOENT') {
          return reply.code(409).send({ error: 'fileMissing' });
        }
        const code = error instanceof ProjectError || error instanceof ChangeError ? error.message : git ? 'gitFailed' : 'fileFailed';
        if (stream) {
          stream.finish({ error: code, diagnostic: gitDiagnostic(error), cancelled: controller.signal.aborted });
          return reply;
        }
        const diagnostic = git && gitDiagnostic(error);
        if (diagnostic) return reply.header('Cache-Control', 'no-store').code(409).send({ error: code, diagnostic });
        return reply.code(409).send({ error: code });
      } finally {
        reads.delete(controller);
        if (write) {
          const rows = registry().snapshot();
          const owner = rows.find(p => p.id === id);
          const family = owner?.parent ?? id;
          const shared = git && ['continueRebase', 'abortRebase', 'fetchRemote', 'pullBranch', 'pullRebase', 'pushBranch', 'publishBranch', 'publishGitHub', 'commitStaged', 'undoCommit', 'revertCommit', 'switchBranch',
            'renameBranch', 'deleteBranch', 'createBranch', 'mergeBranch', 'stashChanges'].includes(action);
          for (const p of rows) {
            if (p.id !== id && !(shared && (p.parent ?? p.id) === family) &&
                !(owner?.git && owner.git.root === p.git?.root)) continue;
            clearTimeout(pending.get(p.id));
            pending.delete(p.id);
            notify(p.id);
          }
        }
      }
    });
  }
  return { abortReads };
}
