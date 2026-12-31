import { gitOperation, operationCommand } from './operation.ts';
import { captureGit } from './diagnostic.ts';
import { conflictActions, conflictOperation, conflictSelection, operationState } from './conflicts.mjs';
import { execFile } from 'node:child_process';
import { createHash, hash } from 'node:crypto';
import { access, constants, copyFile, link, lstat, mkdir, mkdtemp, open, realpath, rename, rm, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { remoteActions, remoteState, runRemote, undoRemotes, TargetError } from './remote.mjs';
import { githubAccount, githubEnvironment, publishGitHub } from './github.mjs';
import { locateRepository, repository, noLinks } from '../directories.ts';
import { trashFile, trashTarget } from '../platform.ts';
import { graphCounts } from './graph-relations.mjs';
export { clearDiffPages } from './diff.mjs';
import { cachedPage, diffPages, streamDiff } from './diff.mjs';

const run = promisify(execFile);
let previews = 0;
const digest = (...parts) => hash('sha256', JSON.stringify(parts));
const writing = new Set();
const stale = 'staleGit';
const restricted = 'protectedFile';

export class ChangeError extends Error {}
export function check(ok, message = stale) {
  if (!ok) throw new ChangeError(message);
}

function gitCommand(args, index) {
  // 不继承外部终端的仓库、工作树和索引覆盖项。
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_NO_LAZY_FETCH = '1';
  env.GIT_ASKPASS = '/usr/bin/false';
  env.GCM_INTERACTIVE = 'never';
  env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=8';
  if (index) env.GIT_INDEX_FILE = index;
  // check-ignore 不支持 literal pathspec，调用方仅传固定的 .env.local。
  // Stash takes no user paths and uses its own :/ pathspec to restore the index.
  const literal = args[0] === 'check-ignore' || args[0] === 'stash' ? [] : ['--literal-pathspecs'];
  return { env, argv:[
    '--no-optional-locks', ...literal, '-c', 'core.fsmonitor=false', ...args,
  ] };
}

export async function git(cwd, args, index, { message, input = message, timeout = 5000, signal, localOnly, readRemote, github, watchCommit } = {}) {
  const { env, argv } = gitCommand(args, index);
  if (github) {
    githubEnvironment(env);
    env.GIT_ALLOW_PROTOCOL = github;
    if (github === 'https') argv.unshift('-c', 'http.followRedirects=false', '-c', 'credential.helper=',
      '-c', 'credential.https://github.com.helper=!gh auth git-credential');
  }
  if (readRemote) env.GIT_ALLOW_PROTOCOL = 'https:http:ssh:file';
  if (localOnly) {
    env.GIT_ALLOW_PROTOCOL = '';
    env.GIT_NO_REPLACE_OBJECTS = '1';
  }
  const operation = gitOperation.getStore();
  const command = operation ? operationCommand('git', argv, { cwd, env, timeout, watchCommit }) :
    run('git', argv, { cwd, env, timeout, signal, maxBuffer:2 * 1024 * 1024, encoding:'buffer' });
  const stdin = command.child.stdin;
  if (input !== undefined) stdin.on('error', () => {});
  // Stream large index and worktree snapshots to blame with backpressure.
  async function feed() {
    if (typeof input === 'function') {
      try {
        await input(chunk => new Promise((resolve, reject) => stdin.write(chunk, error => error ? reject(error) : resolve())));
      } finally { stdin.end(); }
    } else if (input !== undefined) stdin.end(input);
  }
  const [{ stdout }] = await Promise.all([command.catch(captureGit(command.child, args, operation?.output)), feed()]);
  if (message !== undefined) return;
  return new TextDecoder('utf-8', { fatal:true }).decode(stdout);
}

export async function worktree(project, signal) {
  signal?.throwIfAborted();
  await project.verify();
  const cwd = project.path;
  const repo = project.git?.scoped ? await locateRepository(cwd) : await repository(cwd);
  if (project.git) check(project.gitKey === repo.key && project.git.root === repo.root);
  signal?.throwIfAborted();
  const key = digest(project.id, cwd, repo.key, repo.gitDir, repo.common);
  return { ...repo, cwd, key, repoKey:repo.key, prefix:scopePrefix(cwd, repo.root) };
}

// 各工作树的索引独立，但远端引用和部分钩子共用同一个 Git 目录。
export function lockRepository({ common }) {
  check(!writing.has(common), 'repositoryBusy');
  writing.add(common);
  return () => writing.delete(common);
}

export function safePath(path) {
  if (process.platform === 'win32' && path && path.split('/').some(part =>
    /[:<>\"|?*]|[. ]$/.test(part) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))) return false;
  return path && !/[\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) &&
    !path.split('/').some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part));
}

export function sensitive(path) {
  return /(^|\/)(\.env($|[.-])|\.npmrc$|\.netrc$|\.pypirc$|\.ssh\/|\.aws\/|\.gnupg\/|id_(rsa|ed25519|ecdsa)|[^/]*(secret|credential|private[-_]?key|access[-_]?token)|[^/]+\.(pem|key|p12|pfx|jks)$)/i.test(path);
}

function scopePrefix(cwd, root) {
  return cwd === root ? '' : cwd.slice(root.length + 1).replaceAll('\\', '/') + '/';
}

function changeTotals() {
  const paths = new Set();
  let staged = 0, changes = 0, conflicts = 0;
  return {
    add(path, inIndex, inWorktree, conflict) {
      paths.add(path);
      if (inIndex) staged++;
      if (inWorktree) changes++;
      if (conflict) conflicts++;
    },
    read:() => ({ staged, changes, total:paths.size, conflicts }),
  };
}

function parseStatus(raw, key, prefix = '', totals) {
  const records = raw.split('\0');
  check(records.pop() === '');
  const head = records.find(r => r.startsWith('# branch.head '))?.slice(14);
  const oid = records.find(r => r.startsWith('# branch.oid '))?.slice(13);
  check(head && oid);
  let upstream, counts;
  const files = [], seen = new Map();
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const type = record[0];
    if (type === '#') {
      if (record.startsWith('# branch.upstream ')) upstream = record.slice(18);
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(record);
      if (match) {
        const ahead = Number(match[1]), behind = Number(match[2]);
        if (Number.isSafeInteger(ahead) && Number.isSafeInteger(behind)) counts = { ahead, behind };
      }
      continue;
    }
    const fields = record.split(' ');
    const offset = { '1':8, '2':9, 'u':10, '?':1 }[type];
    check(offset && fields.length > offset);
    const full = fields.slice(offset).join(' ');
    const old = type === '2' ? records[++i] : undefined;
    // Porcelain paths start at the checkout root even with a project pathspec.
    if (prefix && (!full.startsWith(prefix) || old !== undefined)) continue;
    const path = full.slice(prefix.length);
    const xy = type === '?' ? '.?' : fields[1];
    const conflict = type === 'u';
    const staged = !conflict && xy[0] !== '.';
    const changes = !conflict && xy[1] !== '.';
    // Background counts need distinct paths, but no file actions or index fingerprints.
    if (totals) {
      totals.add(path, staged, changes, conflict);
      continue;
    }
    const modes = type === '?' ? [] : fields.slice(3, conflict ? 7 : 6);
    const blobs = type === '?' ? [] : conflict ? fields.slice(7, 10) : fields.slice(6, 8);
    const blocked = !safePath(full) || !safePath(path) || sensitive(full) || (type === '2' && (!safePath(old) || sensitive(old))) ||
      modes.some(mode => !['000000', '100644', '100755'].includes(mode));
    const file = { id:digest(key, head, oid, record, old), path, old, xy, staged, changes, conflict, blocked, blobs };
    if (staged && changes) file.partial = true;
    // 删除后同名重建可能同时出现 D. 和 ? 两条记录。
    for (const name of old ? [path, old] : [path]) {
      const other = seen.get(name);
      if (other) file.partial = other.partial = true;
      seen.set(name, file);
    }
    files.push(file);
  }
  if (totals) return { head, oid, upstream, counts, totals:totals.read() };
  const index = digest(files.filter(file => file.staged || file.conflict).map(file => file.id));
  return { head, oid, upstream, counts, files, index };
}

export async function status(tree, signal, index, localOnly = false, totals) {
  // Split renames at the project boundary. Never follow the other side outside the selected folder.
  const scope = tree.prefix ? ['--ignore-submodules=all', '--no-renames', '--', '.'] : ['--ignore-submodules=none'];
  const raw = await git(tree.cwd, ['status', '--porcelain=v2', '--branch', '--ahead-behind', '-z', '-uall', ...scope],
    index, { timeout:signal ? 60000 : 5000, signal, localOnly:localOnly || !!tree.prefix });
  const state = parseStatus(raw, tree.key, tree.prefix, totals);
  if (tree.prefix) state.upstream = undefined;
  return state;
}

async function summary(tree, { files, head, oid, upstream, counts, totals }, signal) {
  const branch = head === '(detached)' ? '' : head;
  const commit = oid === '(initial)' ? '' : oid.slice(0, 7);
  if (files) {
    const current = changeTotals();
    for (const file of files) current.add(file.path, file.staged, file.changes, file.conflict);
    totals = current.read();
  }
  const changeCounts = { ...totals, missing:!!upstream && !counts,
    history:!tree.prefix && commit ? historyVersion(tree, { head, oid }) : undefined };
  const tracking = branch && commit && upstream && counts ? { upstream, ...counts } : undefined;
  const result = { branch, commit, changeCounts, tracking };
  if (tree.prefix || !branch || !commit || upstream) return result;
  const run = args => git(tree.cwd, args, undefined, { signal, localOnly:true });
  const names = await publicationNames(run);
  if (!names?.split('\0').some(key => key.startsWith('remote.'))) return result;
  const refs = await run(['for-each-ref', '--format=%(refname:strip=2)%00%(symref)', 'refs/remotes/']).catch(() => undefined);
  if (refs === undefined) return result;
  const tips = new Set(refs.split('\n').filter(line => line.endsWith('\0')).map(line => line.slice(0, -1)));
  const current = { local:true, name:branch };
  graphPublication([current], names, tips);
  if (current.unpublished) result.unpublished = true;
  return result;
}

export async function projectCounts(cwd, gitKey, id) {
  const repo = await locateRepository(cwd);
  check(repo.key === gitKey);
  const tree = { cwd, key:digest(id, cwd, repo.key, repo.gitDir, repo.common), prefix:scopePrefix(cwd, repo.root) };
  return summary(tree, await status(tree, undefined, undefined, true, changeTotals()));
}

function editable(file) {
  return !file.blocked && !file.conflict && !file.old &&
    ['.M', '.D', '.?', '.A', 'M.', 'D.', 'A.', 'MM', 'AM', 'MD', 'AD'].includes(file.xy);
}

function deleted(file) {
  return (file.xy === 'D.' && !file.partial) || (!file.conflict && file.xy.endsWith('D'));
}

export async function filteredPaths(cwd, paths, signal, localOnly = false) {
  const filtered = new Set();
  if (!paths.length) return filtered;
  const raw = await git(cwd, ['check-attr', '-z', '--stdin', 'filter'], undefined,
    { input:paths.join('\0') + '\0', signal, timeout:60000, localOnly });
  const fields = raw.split('\0');
  check(fields.pop() === '' && fields.length === paths.length * 3);
  for (const [i, path] of paths.entries()) {
    check(fields[i * 3] === path && fields[i * 3 + 1] === 'filter');
    if (!['unspecified', 'unset'].includes(fields[i * 3 + 2])) filtered.add(path);
  }
  return filtered;
}

async function fileVersion(tree, file, index) {
  const path = join(tree.cwd, file.path);
  const stat = await lstat(path, { bigint:true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  let parts;
  if (deleted(file)) {
    check(!stat);
    parts = ['deleted'];
  } else {
    check(stat?.isFile() && stat.nlink === 1n, restricted);
    await access(path, constants.R_OK);
    parts = [String(stat.dev), String(stat.ino), String(stat.ctimeNs), String(stat.size)];
  }
  // 暂存操作校验整个索引，差异只跟随当前文件。
  return { version:digest(file.id, index, ...parts), stamp:digest(...parts), stat };
}

async function restorePath(tree, file, create = false) {
  // A removed file may also have missing parents. Never replace a link or a non-directory.
  let parent = tree.cwd;
  for (const part of file.path.split('/').slice(0, -1)) {
    const next = join(parent, part);
    const dir = await lstat(next).catch(error => { if (error.code !== 'ENOENT') throw error; });
    check(!dir || dir.isDirectory(), restricted);
    if (!dir) {
      if (!create) break;
      await mkdir(next);
    }
    parent = next;
  }
  await access(parent, constants.W_OK | constants.X_OK);
  const path = join(tree.cwd, file.path);
  if (!deleted(file)) await access(path, constants.W_OK);
  return path;
}

export async function changeSnapshot(tree, state, signal) {
  const files = [];
  const conflicted = state.files.some(file => file.conflict);
  const paths = tree.prefix || state.head === '(detached)' ? [] : state.files.filter(editable).map(file => file.path);
  const filtered = await filteredPaths(tree.cwd, paths, signal);
  for (const file of state.files) {
    const { blobs, ...item } = file;
    const writable = !tree.prefix && state.head !== '(detached)' && editable(file) && !filtered.has(file.path);
    if (!file.blocked && (file.changes || file.conflict || (file.staged && !file.old))) {
      // 部分暂存、冲突和分离 HEAD 下的工作区差异也可能反复变化。
      const current = await fileVersion(tree, file, state.index).catch(() => null);
      if (current) {
        item.stamp = current.stamp;
        if (writable) {
          item.version = current.version;
          if (!conflicted && file.xy === '.?' && trashTarget && await restorePath(tree, file).catch(() => false)) {
            item.trash = trashTarget;
          }
          if (!conflicted && ['.M', '.D', 'MM', 'MD', 'AM', 'AD'].includes(file.xy) && /^[0-9a-f]{40,64}$/.test(blobs[1]) &&
              !/^0+$/.test(blobs[1]) && await restorePath(tree, file).catch(() => false)) item.restorable = true;
        }
      } else if (writable || tree.prefix) item.blocked = true;
    }
    // Restoring only the index needs no access to protected working files.
    if (!tree.prefix && state.head !== '(detached)' && file.staged && safePath(file.path) && (!file.old || safePath(file.old))) {
      item.unstage = item.version ?? digest(tree.key, state.index, file.id);
    }
    files.push(item);
  }
  const draft = digest(tree.key, state.head);
  // 同一文件再次保存时，porcelain 记录可能没变，暂存操作的版本仍须更新。
  const config = await lstat(join(tree.common, 'config'), { bigint:true }).catch(() => null);
  const operation = await operationState(tree, state);
  const rebase = operation?.rebase ? { branch:operation.ref?.slice(11), pick:operation.pick } : undefined;
  const version = digest(draft, state.oid, operation, state.upstream, state.counts, String(config?.ctimeNs),
    files.map(file => [file.id, file.stamp, file.version, file.restorable, file.trash]));
  return { head:state.head, files, draft, version, rebase };
}

async function changeList(tree, state, previous, signal) {
  const list = await changeSnapshot(tree, state, signal);
  if (tree.prefix || state.head === '(detached)') return list.version === previous ? { version:previous } : list;
  const remote = await remoteState(tree, state, args => git(tree.cwd, args, undefined, { signal, localOnly:true })).catch(() => null);
  const revision = digest(list.version, remote);
  if (revision === previous) return { version:revision };
  return { ...list, revision, commit:commitVersion(tree, state), remote };
}

async function workingFile(cwd, file, signal, { pages, cached, hashOnly, consume } = {}) {
  const path = join(cwd, file.path);
  if (deleted(file)) {
    const stat = await lstat(path).catch(e => { if (e.code !== 'ENOENT') throw e; });
    check(!stat);
    return;
  }
  // macOS O_NOFOLLOW_ANY 同时拒绝中间目录的符号链接。
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | noLinks);
  try {
    const stat = await handle.stat({ bigint:true });
    check(stat.isFile() && stat.nlink === 1n, restricted);
    if (cached) return;
    const content = createHash('sha256');
    const decoder = hashOnly ? null : new TextDecoder('utf-8', { fatal:true });
    const buffer = Buffer.alloc(64 * 1024);
    let size = 0n;
    while (true) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(buffer);
      if (!bytesRead) break;
      size += BigInt(bytesRead);
      check(size <= stat.size);
      const data = buffer.subarray(0, bytesRead);
      content.update(data);
      if (consume) await consume(data);
      if (hashOnly) continue;
      check(!data.includes(0), 'binaryFile');
      const text = decoder.decode(data, { stream:true });
      pages?.write(text);
    }
    const tail = decoder?.decode();
    if (tail) pages?.write(tail);
    check(size === stat.size && stat.ctimeNs === (await handle.stat({ bigint:true })).ctimeNs);
    return digest(String(stat.dev), String(stat.ino), String(stat.ctimeNs), stat.mode.toString(), content.digest('hex'));
  } finally {
    await handle.close();
  }
}

function patchCommand(args, mode, paths) {
  const command = gitCommand(['-c', 'diff.suppressBlankEmpty=false', ...args,
    ...(mode === 'full' ? ['--unified=1000000000'] : []), ...(paths ? ['--', ...paths] : [])]);
  command.env.GIT_ALLOW_PROTOCOL = '';
  command.env.GIT_NO_REPLACE_OBJECTS = '1';
  command.env.LC_ALL = 'C';
  return command;
}

async function preview(tree, file, request, signal) {
  check(!file.blocked, restricted);
  const { side, stamp, version, mode } = request;
  check(['staged', 'changes', 'conflict'].includes(side) && file[side]);
  const { cwd } = tree;
  const page = Number(request.page);
  const paths = file.old && side === 'staged' ? [file.old, file.path] : [file.path];
  const query = args => git(cwd, args, undefined, { signal, timeout:60000 });
  check(!(await filteredPaths(cwd, paths, signal)).size, restricted);
  const skipWorking = side === 'staged' && (file.partial || file.old);
  const key = digest(file.id, side, stamp, mode);
  const hit = version && (stamp || skipWorking) && cachedPage(key, version, page);
  const added = file.xy === '.?';
  let pages = !hit ? diffPages(page, added, mode) : null;
  const current = skipWorking ? null : await workingFile(cwd, file, signal, { pages:added ? pages : null, cached:hit });
  const flags = side === 'staged' ? ['--cached'] : [];
  if (tree.prefix) flags.push('--relative', '--no-renames');
  else if (file.old && side === 'staged') flags.push('--find-renames');
  if (file.old || file.partial) {
    // 重命名或删除后原路径可能变成目录，拒绝把目录下其他文件带入预览。
    const names = await query(['diff', ...flags, '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--', ...paths]);
    check(names.split('\0').every(name => !name || paths.includes(name)), restricted);
  }
  if (hit) return { hit };
  for (const blob of new Set(file.blobs)) {
    if (/^0+$/.test(blob)) continue;
    check(/^[0-9a-f]{40,64}$/.test(blob));
    const size = Number(await query(['cat-file', '-s', blob]));
    check(Number.isSafeInteger(size) && size >= 0, restricted);
  }
  const patch = createHash('sha256');
  if (!added) {
    const command = patchCommand(['diff', ...flags, '--no-ext-diff', '--no-textconv', '--no-color'], mode, paths);
    await readPatch(cwd, command, signal, patch, pages);
    // Renames and permission-only changes may have no hunk. Read the selected index blob, never the working copy.
    const indexed = file.blobs[1];
    if (mode === 'full' && !pages.hasRows() && indexed && !/^0+$/.test(indexed)) {
      pages = diffPages(page, false, 'blob');
      await readPatch(cwd, patchCommand(['cat-file', 'blob', indexed]), signal, patch, pages, true);
    }
  }
  const revision = digest(key, current, patch.digest('hex'));
  if (version) check(revision === version);
  return { version:revision, pages, key };
}

async function readPatch(cwd, { argv, env }, signal, patch, pages, blob = false) {
  const decoder = new TextDecoder('utf-8', { fatal:true, ignoreBOM:blob });
  let tail = '\n';
  await streamDiff(cwd, argv, env, signal, data => {
    patch.update(data);
    const text = decoder.decode(data, { stream:true });
    const joined = tail + text;
    check(!text.includes('\0') && (blob || !/[\r\n\u2028\u2029]Binary files /.test(joined)), 'binaryFile');
    tail = joined.slice(-14);
    pages?.write(text);
  });
  decoder.decode();
}

async function selection(tree, request, signal) {
  const state = request.row === undefined ? await status(tree, signal) : await cursorStatus(tree, request, signal);
  const { files, index } = state;
  const file = files.find(item => item.id === request.file);
  check(file);
  if (!file.blocked && (request.stamp || editable(file))) {
    check((await fileVersion(tree, file, index)).stamp === request.stamp);
  }
  const detail = await preview(tree, file, request, signal);
  return { file, detail, state };
}

async function stagedEntries(cwd, index, signal) {
  const raw = await git(cwd, ['diff', '--cached', '--raw', '-z', '--no-renames', '--no-abbrev',
    '--no-ext-diff', '--no-textconv', '--ignore-submodules=none'], index, { signal, timeout:60000 });
  const fields = raw.split('\0');
  check(fields.pop() === '' && fields.length % 2 === 0);
  const entries = new Map();
  for (let i = 0; i < fields.length; i += 2) entries.set(fields[i + 1], fields[i]);
  return entries;
}

async function indexSelection(tree, request, signal, project) {
  if (request.action === 'stageConflict') {
    const { file, oid } = await conflictSelection(project, tree, request, signal);
    return { files:[file], stage:true, oid };
  }
  const state = await status(tree, signal);
  const { action, side, version } = request;
  const stage = action === 'stageFile' || action === 'stageGroup' || action === 'stageDirectory';
  check(side === (stage ? 'changes' : 'staged') && state.head !== '(detached)');
  const directory = action === 'stageDirectory' || action === 'unstageDirectory';
  const group = directory || action === 'stageGroup' || action === 'unstageGroup';
  const selection = group ? state : { ...state, files:state.files.filter(file => file.id === request.file) };
  const snapshot = await changeSnapshot(tree, selection, signal);
  const token = stage ? 'version' : 'unstage';
  const files = snapshot.files.filter(file => file[side] && file[token]);
  check(files.length && (group ? snapshot.version : files[0][token]) === version);
  if (directory) {
    // Derive the directory from a verified member. Only literal eligible file paths reach Git.
    const member = files.find(file => file.id === request.file);
    const depth = Number(request.depth);
    check(member && safePath(member.path) && !member.old && Number.isSafeInteger(depth) &&
      depth > 0 && String(depth) === request.depth);
    const parts = member.path.split('/');
    check(depth < parts.length);
    const prefix = parts.slice(0, depth).join('/') + '/';
    const selected = files.filter(file => !file.old && file.path.startsWith(prefix));
    return { files:selected, stage, oid:state.oid };
  }
  return { files, stage, oid:state.oid };
}

// 二进制文件同样校验内容，不依赖文本差异能否预览。
async function indexRevision(tree, files, signal) {
  const contents = [];
  for (const file of files) {
    contents.push(await workingFile(tree.cwd, file, signal, { hashOnly:true }));
  }
  return digest(contents);
}

async function indexStat(index) {
  try {
    const stat = await lstat(index, { bigint:true });
    check(stat.isFile() && stat.nlink === 1n);
    return stat;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function changeIndex(project, tree, request, signal) {
  const release = lockRepository(tree);
  try {
    const { files, stage, oid } = await indexSelection(tree, request, signal, project);
    const names = files.flatMap(file => !stage && file.xy.startsWith('R') ? [file.old, file.path] : [file.path]);
    const paths = new Set(names);
    check(paths.size === names.length);
    const revision = stage && await indexRevision(tree, files, signal);
    const index = join(tree.gitDir, 'index');
    const lock = index + '.lock';
    // 独占 Git 的 index.lock。Git 只修改副本，校验通过后再原子替换该工作树的索引。
    const handle = await open(lock, 'wx', 0o600);
    try {
      await handle.close();
      const stat = await indexStat(index);
      if (stat) await copyFile(index, lock);
      else {
        check(oid === '(initial)');
        await git(tree.cwd, ['read-tree', '--empty'], lock, { signal });
      }
      await indexSelection(tree, request, signal, project);
      const before = await stagedEntries(tree.cwd, undefined, signal);
      const input = [...paths].join('\0') + '\0';
      // 首次提交前没有可供 restore 使用的 HEAD，只从索引副本移除指定条目。
      const args = !stage && oid === '(initial)' ? ['update-index', '--force-remove', '-z', '--stdin'] :
        [...(stage ? ['add'] : ['restore', '--staged']), '--pathspec-from-file=-', '--pathspec-file-nul'];
      await git(tree.cwd, args, lock, { input, timeout:120000, signal });
      const after = await stagedEntries(tree.cwd, lock, signal);
      // 部分暂存后又改回 HEAD 或删除新增文件，暂存后可能不再有该路径的差异。
      if (stage) {
        const result = await status(tree, signal, lock);
        check(!result.files.some(file => paths.has(file.path) && (file.changes || file.conflict)));
      }
      for (const path of paths) {
        check(before.get(path) !== after.get(path) && (stage || !after.has(path)));
        before.delete(path);
        after.delete(path);
      }
      check(before.size === after.size && [...before].every(([name, entry]) => after.get(name) === entry));
      const current = await worktree(project, signal);
      check(tree.key === current.key);
      if (stage) check(await indexRevision(current, files, signal) === revision);
      await indexSelection(current, request, signal, project);
      const latest = await indexStat(index);
      check(stat?.ino === latest?.ino && stat?.ctimeNs === latest?.ctimeNs);
      await project.verify();
      signal.throwIfAborted();
      if (request.action === 'stageConflict') project.check();
      await rename(lock, index);
    } catch (error) {
      await unlink(lock);
      throw error;
    }
  } finally {
    release();
  }
}

async function restoreChanges(project, tree, request, signal) {
  check(request.side === 'changes', 'invalidRequest');
  check(project.version === request.projectVersion);
  check(project.guardRestore, 'branchClients');
  let restored = 0, total = 0;
  const release = lockRepository(tree);
  try {
    const index = join(tree.gitDir, 'index');
    const lock = index + '.lock';
    const handle = await open(lock, 'wx', 0o600);
    try {
      await handle.close();
      const stat = await indexStat(index);
      // Hold the real index stable. Any index refresh by restore stays in the disposable copy.
      if (stat) await copyFile(index, lock);
      async function inspect() {
        const current = await worktree(project, signal);
        check(tree.key === current.key);
        await checkOperation(current, ['BISECT_START']);
        const state = await status(current, signal, stat ? lock : undefined, true);
        check(stat || state.oid === '(initial)');
        check(!state.files.some(file => file.conflict), 'operationPending');
        const snapshot = await changeSnapshot(current, state, signal);
        check(snapshot.version === request.version);
        const files = snapshot.files.filter(file => (file.restorable || file.trash) &&
          (request.action === 'restoreGroup' || file.id === request.file));
        // A client confirming a tracked-only restore must never implicitly trash new files.
        check(String(files.filter(file => file.trash).length) === (request.trashCount ?? '0'));
        check(files.length && new Set(files.map(file => file.path)).size === files.length);
        return files;
      }
      const files = await inspect();
      const paths = files.map(file => file.path);
      total = files.length;
      // Materialize the exact index entries before the last check, without touching the working tree.
      const tracked = files.filter(file => file.restorable).map(file => file.path);
      const stage = tracked.length ? await mkdtemp(join(tree.gitDir, 'restore-')) : undefined;
      try {
        if (stage) {
          await git(tree.cwd, ['checkout-index', '--prefix=' + stage + '/', '-z', '--stdin'], lock,
            { input:tracked.join('\0') + '\0', signal, localOnly:true, timeout:120000 });
          for (const path of tracked) check((await lstat(join(stage, path))).isFile(), restricted);
        }
        await project.guardRestore(paths, async verify => {
          await inspect();
          await project.verify();
          await checkOperation(tree, ['BISECT_START']);
          const latest = await indexStat(index);
          check(stat?.ino === latest?.ino && stat?.ctimeNs === latest?.ctimeNs);
          verify();
          for (const file of files) {
            const path = await restorePath(tree, file, !file.trash);
            const current = await fileVersion(tree, file);
            check(current.stamp === file.stamp);
            verify();
            signal.throwIfAborted();
            if (file.trash) {
              const { dev, ino, ctimeNs } = current.stat;
              await trashFile(path, dev, ino, ctimeNs).catch(() => { throw new ChangeError('trashFailed'); });
            } else {
              const source = join(stage, file.path);
              // A file recreated after confirmation must never be replaced by a deletion restore.
              if (deleted(file)) await link(source, path);
              else await rename(source, path);
            }
            restored++;
          }
        });
      } finally {
        if (stage) await rm(stage, { recursive:true, force:true });
      }
    } finally {
      await unlink(lock);
    }
    return { restored, total };
  } catch (error) {
    if (!restored) throw error;
    return { restored, total, incomplete:true };
  } finally {
    release();
  }
}

export const changeActions = new Set(['viewChanges', 'viewDiff', 'stageFile', 'unstageFile', 'stageGroup', 'unstageGroup', 'restoreFile', 'restoreGroup']);

function commitVersion(tree, { head, oid, files }) {
  const staged = files.filter(file => file.staged);
  if (!staged.length || staged.some(file => file.blocked) || head === '(detached)' || files.some(file => file.conflict)) return null;
  return digest(tree.key, head, oid, staged.map(file => file.id));
}

async function checkOperation(tree, extra = []) {
  for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', ...extra]) {
    const marker = await lstat(join(tree.gitDir, name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    check(!marker, 'operationPending');
  }
}

async function verifyCommit(project, tree, version) {
  const current = await worktree(project);
  check(current.key === tree.key);
  await checkOperation(tree);
  const state = await status(current);
  check(version && commitVersion(current, state) === version, 'staleIndex');
  const entries = await stagedEntries(tree.cwd);
  const paths = new Set(state.files.filter(file => file.staged)
    .flatMap(file => file.xy.startsWith('R') ? [file.old, file.path] : [file.path]));
  check(entries.size === paths.size && [...entries.keys()].every(path => paths.has(path) &&
    safePath(path) && !sensitive(path)), 'staleIndex');
}

async function commitStaged(project, tree, { version, message }) {
  check(message.trim() && !message.includes('\0'), 'emptyMessage');
  const release = lockRepository(tree);
  try {
    await verifyCommit(project, tree, version);
    const index = join(tree.gitDir, 'index'), lock = index + '.lock';
    const handle = await open(lock, 'wx', 0o600);
    try {
      await handle.close();
      const stat = await lstat(index);
      check(stat.isFile() && stat.nlink === 1);
      await copyFile(index, lock);
      // 在持有原索引锁时复核，提交及 hooks 使用同一个索引副本。
      await verifyCommit(project, tree, version);
      await git(tree.cwd, ['commit', '--quiet', '--file=-'], lock, { message, timeout:60000, watchCommit:true });
      await rename(lock, index);
    } catch (error) {
      await unlink(lock);
      if (error instanceof ChangeError) throw error;
      throw new ChangeError('commitFailed', { cause:error });
    }
  } finally {
    release();
  }
}
for (const action of conflictActions) changeActions.add(action);
changeActions.add('commitStaged');
changeActions.add('stageDirectory');
changeActions.add('unstageDirectory');
changeActions.add('viewBranches');
changeActions.add('switchBranch');
changeActions.add('renameBranch');
changeActions.add('deleteBranch');
changeActions.add('createBranch');
changeActions.add('mergeBranch');
changeActions.add('stashChanges');
changeActions.add('viewHistory');
changeActions.add('viewFileHistory');
changeActions.add('viewLineBlame');
changeActions.add('viewGraph');
changeActions.add('viewHistoryRefs');
changeActions.add('viewHistoryFiles');
changeActions.add('viewHistoryDiff');
changeActions.add('viewHistorySource');
changeActions.add('viewUndo');
changeActions.add('viewGitHub');
changeActions.add('publishGitHub');
changeActions.add('undoCommit');
changeActions.add('revertCommit');
for (const action of remoteActions) changeActions.add(action);

const historySize = 10;
const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const historyVersion = (tree, state) => digest(tree.key, state.head, state.oid);
const historyGit = (tree, args, signal) => git(tree.cwd, args, undefined, { localOnly:true, signal, timeout:15000 });
const revertMarkers = ['index.lock', 'BISECT_START'];

async function historyPage(tree, state, page, signal) {
  if (state.oid === '(initial)') return { entries:[], more:false };
  check(objectId.test(state.oid));
  const raw = await historyGit(tree, ['log', '--no-notes', '--no-show-signature', '--no-decorate', '--no-color',
    '--no-patch', '-z', '--format=%H%x00%P%x00%an%x00%at%x00%s%x00%B', '--max-count=' + (historySize + 1),
    '--skip=' + page * historySize, state.oid, '--'], signal);
  const fields = raw.split('\0');
  check(fields.pop() === '' && fields.length % 6 === 0);
  const entries = [];
  for (let i = 0; i < fields.length && entries.length < historySize; i += 6) {
    const [oid, parents, author, stamp, subject, body] = fields.slice(i, i + 6);
    const time = Number(stamp) * 1000;
    check(objectId.test(oid) && Number.isFinite(new Date(time).getTime()));
    const message = body.replace(/\r\n/g, '\n').replace(/\n$/, '');
    const target = digest(historyVersion(tree, state), page, oid);
    entries.push({ oid, target, subject, message, author, time, root:!parents, singleParent:objectId.test(parents) });
  }
  return { entries, more:fields.length > historySize * 6 };
}

async function historyHead(tree, signal) {
  const raw = await historyGit(tree, ['status', '--porcelain=v2', '--branch', '--no-ahead-behind',
    '-z', '-uno', '--ignore-submodules=all'], signal);
  return parseStatus(raw, tree.key);
}

async function viewHistory(project, tree, request, signal) {
  const state = await historyHead(tree, signal);
  check(historyVersion(tree, state) === request.version);
  const page = await historyPage(tree, state, Number(request.page), signal);
  const pending = await checkOperation(tree, revertMarkers).then(() => false, () => true);
  await project.verify();
  if (state.oid !== '(initial)') {
    check((await historyGit(tree, ['rev-parse', '--verify', 'HEAD'], signal)).trim() === state.oid);
  }
  return { ...page, pending };
}

function historyFile(target, record, path, old) {
  const state = record.split(' ').at(-1)[0];
  check(path && (state !== 'R' || old));
  const blocked = [path, old].some(name => name && (!safePath(name) || sensitive(name))) ||
    !/^:(000000|100644|100755) (000000|100644|100755) /.test(record);
  return { id:digest(target, record, old, path), path, old, state, blocked };
}

async function cursorHead(tree, signal) {
  // Read only the ref and its tip. Cursor movement must not refresh the whole worktree.
  const [oid, ref] = (await historyGit(tree, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'], signal)).split('\n');
  check(objectId.test(oid) && (ref === 'HEAD' || ref.startsWith('refs/heads/')));
  const head = ref === 'HEAD' ? '(detached)' : ref.slice(11);
  return { head, oid };
}

async function viewLineBlame(project, tree, request, signal) {
  const { path, old, line, text, version } = request;
  const paths = old ? [old, path] : [path];
  check(paths.every(name => safePath(name) && !sensitive(name)), restricted);
  const file = join(tree.cwd, path);
  async function verify() {
    await project.verify();
    const stat = await lstat(file);
    check(stat.isFile() && stat.nlink === 1 && await realpath(file) === file, restricted);
    const { head, oid } = await cursorHead(tree, signal);
    check(historyVersion(tree, { head, oid }) === version && !writing.has(tree.common));
    return oid;
  }
  const tip = await verify();
  await access(file, constants.R_OK);
  check(!(await filteredPaths(tree.cwd, paths, signal, true)).size, restricted);
  const source = old || path;
  const entry = await historyGit(tree, ['ls-tree', '-z', tip, '--', source], signal);
  if (!entry) return {};
  check(/^100(644|755) blob [a-f0-9]+\t/.test(entry) && entry.slice(entry.indexOf('\t') + 1) === source + '\0', restricted);
  const tracked = await historyGit(tree, ['ls-files', '--stage', '-z', '--', path], signal);
  if (!tracked) return {};
  check(/^100(644|755) [a-f0-9]+ 0\t/.test(tracked) && tracked.slice(tracked.indexOf('\t') + 1) === path + '\0', restricted);
  if (old) {
    // A client-supplied origin is valid only for this exact staged rename.
    const raw = await historyGit(tree, ['diff-index', '--cached', '--find-renames', '--no-ext-diff', '--no-textconv',
      '-z', tip, '--', old, path], signal);
    const [record, from, to, end] = raw.split('\0');
    check(/ R\d+$/.test(record) && from === old && to === path && end === '');
  }
  const result = await blameLine(tree, version, source, line, signal, { input:text });
  await verify();
  return result;
}

async function blameLine(tree, version, source, line, signal, { revision, input }) {
  const raw = await git(tree.cwd, ['-c', 'core.quotePath=false', 'blame', '--no-textconv', '--incremental',
    '-L', line + ',' + line, ...(revision ? [revision] : ['--contents', '-']), '--', source],
    undefined, { input, signal, localOnly:true });
  const [header, ...fields] = raw.split('\n');
  const [oid, original, current, count] = header.split(' ');
  check(objectId.test(oid) && current === line && count === '1' && /^[1-9]\d*$/.test(original));
  if (/^0+$/.test(oid)) return {};
  const value = key => fields.find(field => field.startsWith(key + ' '))?.slice(key.length + 1);
  const filename = value('filename');
  const origin = filename?.startsWith('"') ? JSON.parse(filename) : filename;
  check(safePath(origin) && !sensitive(origin), restricted);
  const time = Number(value('author-time')) * 1000;
  check(Number.isFinite(new Date(time).getTime()));
  return { commit:{ oid, target:digest('file', version, oid), path:origin, line:Number(original),
    author:value('author'), time, subject:value('summary') ?? '' } };
}

// Resolve a visual row only against the exact, versioned page the client read.
function diffLine(result, request) {
  const row = result.rows[Number(request.row)];
  check(row && ['removed', 'added', 'context'].includes(row[0]));
  const removed = row[0] === 'removed';
  const line = row[removed ? 3 : 2];
  check(Number.isSafeInteger(line) && line > 0);
  return { removed, line:String(line) };
}

async function cursorStatus(tree, request, signal) {
  // Limit status to the displayed file. The porcelain record (including HEAD and rename)
  // must still match the ID returned by the original, unrestricted status.
  const paths = request.old ? [request.old, request.path] : [request.path];
  check(paths.every(path => safePath(path) && !sensitive(path)), restricted);
  const raw = await historyGit(tree, ['status', '--porcelain=v2', '--branch', '--no-ahead-behind',
    '-z', '-uall', '--ignore-submodules=none', '--', ...paths], signal);
  const state = parseStatus(raw, tree.key);
  check(state.files.some(file => file.id === request.file && file.path === request.path && (file.old ?? '') === request.old));
  check(historyVersion(tree, state) === request.history && !writing.has(tree.common));
  return state;
}

async function changeLine(tree, state, file, request, result, signal) {
  const { line, removed } = diffLine(result, request);
  const [before, indexed] = file.blobs;
  if (!before || /^0+$/.test(before)) return {};
  const source = file.old ?? file.path;
  const staged = request.side === 'staged';
  if (!staged && file.old) check(!(await filteredPaths(tree.cwd, [source], signal, true)).size, restricted);
  if (removed && staged) return blameLine(tree, request.history, source, line, signal, { revision:state.oid });
  // Staged additions/context and unstaged deletions are both from the index. In
  // particular, a deleted, partially staged line need not have any commit at all.
  async function input(consume) {
    if (!staged && !removed) return workingFile(tree.cwd, file, signal, { consume });
    check(objectId.test(indexed) && !/^0+$/.test(indexed));
    const { argv, env } = patchCommand(['cat-file', 'blob', indexed]);
    await streamDiff(tree.cwd, argv, env, signal, consume);
  }
  return blameLine(tree, request.history, source, line, signal, { input });
}

async function viewFileHistory(project, tree, request, signal) {
  const state = await historyHead(tree, signal);
  check(historyVersion(tree, state) === request.version && objectId.test(state.oid));
  check(safePath(request.path) && !sensitive(request.path), restricted);
  check(!(await filteredPaths(tree.cwd, [request.path], signal, true)).size, restricted);
  // With --follow, --skip can count commits before path filtering. Resume from the
  // previous page's last parent and use the path as it was on that side of a rename.
  if (request.before) {
    const base = await historyGit(tree, ['merge-base', request.before, state.oid], signal).catch(() => '');
    check(base.trim() === request.before);
  }
  // Follow the same first-parent comparisons shown by the viewer, including merge commits.
  const raw = await historyGit(tree, ['log', '--first-parent', '--diff-merges=first-parent', '--follow',
    '--no-show-signature', '--no-notes', '--no-decorate', '--no-color', '--no-ext-diff', '--no-textconv',
    '--find-renames', '--raw', '--no-abbrev', '-z', '--format=%H%x00%an%x00%at%x00%s',
    '--max-count=' + (historySize + 1), request.before ? request.before + '^1' : state.oid, '--', request.path], signal);
  const fields = raw.split('\0');
  check(fields.pop() === '');
  const entries = [];
  let expected = request.path;
  let more = false;
  for (let i = 0; i < fields.length;) {
    if (entries.length === historySize) { more = true; break; }
    const oid = fields[i++], author = fields[i++], time = Number(fields[i++]) * 1000, subject = fields[i++];
    check(objectId.test(oid) && Number.isFinite(new Date(time).getTime()));
    const record = fields[i++].trimStart();
    const old = / [RC]\d+$/.test(record) ? fields[i++] : undefined;
    const path = fields[i++];
    check(path === expected, restricted);
    if (old) expected = old;
    const target = digest('file', request.version, oid);
    let file = historyFile(target, record, path, old);
    if (file.blocked) {
      check(entries.length, restricted);
      break;
    }
    // --follow may report a copy where the commit's rename-only diff reports an addition.
    if (file.state === 'C') {
      const [, mode, , after] = record.split(' ');
      file = historyFile(target, ':000000 ' + mode + ' ' + '0'.repeat(after.length) + ' ' + after + ' A', path);
    }
    entries.push({ oid, author, time, subject, target, file });
    // An earlier file with the same name, or the origin of a copy, is a separate history.
    if (file.state === 'A') break;
  }
  await project.verify();
  check(historyVersion(tree, await historyHead(tree, signal)) === request.version);
  return { entries, more };
}

async function outgoingCommits(tree, state, upstream, tip, signal) {
  if (!upstream || state.upstream !== upstream || !objectId.test(tip) || !objectId.test(state.oid) ||
      state.head === '(detached)') return;
  // Use immutable tips. Ahead commits need not be adjacent or ordered by date.
  const raw = await historyGit(tree, ['rev-list', state.oid, '^' + tip, '--'], signal).catch(() => null);
  if (raw === null) return;
  const ids = raw.trimEnd().split('\n').filter(Boolean);
  if (ids.every(id => objectId.test(id))) return ids;
}

function comparisonBase(history, ref, oid, remote) {
  const local = ref.startsWith('refs/heads/');
  return { name:ref.slice(local ? 'refs/heads/'.length : 'refs/remotes/'.length), local, remote, oid,
    target:digest(history, ref, oid) };
}

async function historyRefs(tree, state, signal, includeOutgoing = false) {
  const branch = 'refs/heads/' + state.head;
  const prefix = 'refs/remotes/';
  const raw = await historyGit(tree, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)%00%(upstream)',
    prefix, 'refs/heads/'], signal);
  const labels = {}, refs = new Map(), defaults = new Map();
  let tracked;
  for (const row of raw.split('\n')) {
    const [name, oid, link, upstream] = row.split('\0');
    if (name === branch && state.head !== '(detached)') tracked = upstream;
    if (!objectId.test(oid)) continue;
    if (link) {
      if (name.startsWith(prefix) && name.endsWith('/HEAD')) defaults.set(name.slice(prefix.length, -5), link);
      continue;
    }
    refs.set(name, oid);
    if (name.startsWith(prefix)) (labels[oid] ??= []).push(name.slice(prefix.length));
  }
  const bases = [];
  const included = new Set();
  const history = historyVersion(tree, state);
  function add(name, remote) {
    const oid = refs.get(name);
    if (!oid || included.has(name) || name === branch || state.oid === '(initial)') return;
    included.add(name);
    bases.push(comparisonBase(history, name, oid, remote));
  }
  if (tracked) add(tracked, '');
  else if (state.head !== '(detached)' && state.oid !== '(initial)') {
    const names = (await historyGit(tree, ['remote'], signal)).split('\n');
    for (const [remote, name] of defaults) {
      if (names.includes(remote) && name.startsWith(prefix + remote + '/')) add(name, remote);
    }
  }
  for (const name of refs.keys()) add(name);
  const upstream = tracked && refs.has(tracked) ? tracked.replace(/^refs\/(heads|remotes)\//, '') : undefined;
  const outgoing = includeOutgoing ? await outgoingCommits(tree, state, upstream, refs.get(tracked), signal) : undefined;
  return { labels, bases, upstream, outgoing };
}

function graphRefs(tree, signal, tags = true) {
  return historyGit(tree, ['for-each-ref', '--sort=refname',
    '--format=%(refname)%00%(objectname)%00%(symref)%00%(*objectname)%00%(tree)%00%(upstream)',
    'refs/heads/', 'refs/remotes/', ...(tags ? ['refs/tags/'] : [])], signal);
}

function graphSnapshot(tree, state, raw) {
  const labels = new Map(), refs = new Map(), pairs = [];
  const history = historyVersion(tree, state);
  const branch = state.head === '(detached)' ? undefined : 'refs/heads/' + state.head;
  for (const record of raw.split('\n')) {
    const [ref, id, link, peeled, treeId, upstream] = record.split('\0');
    const oid = peeled || id;
    if (link || !objectId.test(oid)) continue;
    const [, kind, ...parts] = ref.split('/');
    const name = parts.join('/');
    if (kind !== 'tags') {
      const { target, local } = comparisonBase(history, ref, id);
      refs.set(ref, { treeId, upstream, item:{ name, refId:digest('graph-ref', ref), oid:id, local, current:ref === branch, target } });
    }
    if (!labels.has(oid)) labels.set(oid, []);
    labels.get(oid).push({ kind, name });
  }
  const head = refs.get(branch);
  if (branch && objectId.test(state.oid)) check(head?.item.oid === state.oid);
  function pair(target, left, right, tracked = false) {
    const reverse = digest('reverse', target);
    const value = { target, reverse, sameTree:!!left.treeId && left.treeId === right.treeId };
    pairs.push({ target, reverse, left:left.item.oid, right:right.item.oid, tracked, value });
    return value;
  }
  for (const entry of refs.values()) {
    const { item, upstream } = entry;
    if (!item.current && objectId.test(state.oid)) {
      item.relation = pair(item.target, head ?? { item:{ oid:state.oid } }, entry);
    }
    if (!item.local || !upstream) continue;
    const other = refs.get(upstream);
    item.upstream = { name:upstream.replace(/^refs\/(heads|remotes)\//, ''), target:other?.item.target };
    if (other && entry !== other) {
      item.sync = pair(digest('tracking', item.target, other.item.target), entry, other, item.current);
    }
  }
  return { labels, branches:[...refs.values()].map(entry => entry.item), pairs, tracked:head?.item.upstream?.name };
}

// The scope travels with page tokens so details and comparisons use the identical revision walk.
// Topological or date order, all or local refs, then an optional server-issued branch ID.
const graphScope = /^[td][al](?:[0-9a-f]{64})?$/;

function publicationNames(run) {
  return run(['config', '--null', '--name-only', '--get-regexp', '^(branch\\..*\\.(merge|remote)|remote\\..*\\.url)$'])
    .catch(error => error.code === 1 ? '' : undefined);
}

function graphPublication(branches, names, tips) {
  const keys = names?.split('\0') ?? [];
  const configured = new Set(keys);
  const remotes = [...configured].filter(key => key.startsWith('remote.')).map(key => key.slice(7, -4));
  const bindings = new Map();
  for (const key of keys) {
    if (key.endsWith('.remote')) bindings.set(key, (bindings.get(key) ?? 0) + 1);
  }
  for (const item of branches) {
    if (!item.local || item.upstream) continue;
    const prefix = 'branch.' + item.name;
    item.unresolved = names === undefined || configured.has(prefix + '.merge');
    // Check the full local snapshot before the display scope hides remote refs.
    if (!item.unresolved && remotes.length && (bindings.get(prefix + '.remote') ?? 0) <= 1 &&
        !remotes.some(remote => tips.has(remote + '/' + item.name))) item.unpublished = true;
  }
}

async function graphPage(tree, state, page, signal, mode = 'page', scope = 'ta') {
  const before = await graphRefs(tree, signal);
  const { labels, branches, pairs, tracked } = graphSnapshot(tree, state, before);
  const history = historyVersion(tree, state);
  // Keep existing page and bookmark revisions independent of upstream configuration.
  const snapshot = digest(history, before.replace(/\0[^\0\n]*\0[^\0\n]*\n/g, '\n'));
  const revision = scope === 'ta' ? snapshot : digest(snapshot, scope);
  const remote = scope[1] === 'a';
  const filter = scope.slice(2);
  const branch = branches.find(item => item.refId === filter);
  if (filter) check(branch && (remote || branch.local));
  const pageSize = 80;
  const count = mode === 'scan' ? pageSize * 8 : pageSize;
  const tip = state.oid === '(initial)' ? [] : [state.oid];
  const roots = branch ? [branch.oid] : ['--branches', ...(remote ? ['--remotes'] : []), ...tip];
  const raw = await historyGit(tree, ['log', scope[0] === 'd' ? '--date-order' : '--topo-order',
    '--no-show-signature', '--no-notes', '--no-patch',
    '--no-color', '--no-decorate', '--format=%H%x00%P%x00%an%x00%at%x00%s', '-z', '--skip=' + page * pageSize,
    '--max-count=' + (count + 1), ...roots, '--'], signal);
  let outgoing;
  if (mode === 'page') {
    const run = (args, input) => git(tree.cwd, args, undefined, { localOnly:true, signal, input, timeout:15000 });
    const result = await graphCounts(digest(history, before), pairs, run, signal);
    for (const pair of pairs) Object.assign(pair.value, result.counts?.get(pair.target));
    if (tracked && tracked === state.upstream) outgoing = result.outgoing;
    // A removed remote may leave branch.*.merge configured but no resolvable upstream.
    if (branches.some(item => item.local && !item.upstream)) {
      const tips = new Set(branches.filter(item => !item.local).map(item => item.name));
      graphPublication(branches, await publicationNames(run), tips);
    }
  }
  check(before === await graphRefs(tree, signal) && historyVersion(tree, await historyHead(tree, signal)) === historyVersion(tree, state));
  const fields = raw.split('\0');
  check(fields.pop() === '' && fields.length % 5 === 0);
  const entries = [];
  for (let i = 0; i < fields.length && entries.length < count; i += 5) {
    const [oid, rawParents, author, stamp, subject] = fields.slice(i, i + 5);
    const parents = rawParents ? rawParents.split(' ') : [];
    const time = Number(stamp) * 1000;
    check(objectId.test(oid) && parents.every(parent => objectId.test(parent)) && Number.isFinite(new Date(time).getTime()));
    entries.push({ oid, parents, author, time, subject, labels:(labels.get(oid) ?? []).filter(label => remote || label.kind !== 'remotes'), head:oid === state.oid,
      target:digest('graph', revision, page + Math.floor(entries.length / pageSize), oid) });
  }
  const result = { entries, more:fields.length > count * 5, revision, pageSize };
  if (mode === 'scan') return result;
  const tags = [];
  for (const [oid, refs] of labels) {
    for (const ref of refs) if (ref.kind === 'tags') tags.push({ name:ref.name, oid });
  }
  return { ...result, upstream:state.upstream, outgoing, branches:branches.filter(item => remote || item.local), tags };
}

async function branchRange(tree, state, target, signal) {
  const raw = await graphRefs(tree, signal, false);
  const { pairs } = graphSnapshot(tree, state, raw);
  const pair = pairs.find(item => item.target === target || item.reverse === target);
  check(pair);
  return pair.target === target ? [pair.right, pair.left] : [pair.left, pair.right];
}

async function branchCommits(tree, state, target, page, signal) {
  const [base, tip] = await branchRange(tree, state, target, signal);
  const raw = await historyGit(tree, ['log', '--topo-order', '--no-show-signature', '--no-notes', '--no-patch',
    '--no-color', '--no-decorate', '--format=%H%x00%P%x00%s', '-z', '--skip=' + page * historySize,
    '--max-count=' + (historySize + 1), tip, '^' + base, '--'], signal);
  const fields = raw.split('\0');
  check(fields.pop() === '' && fields.length % 3 === 0);
  const entries = [];
  for (let i = 0; i < fields.length && entries.length < historySize; i += 3) {
    const [oid, parents, subject] = fields.slice(i, i + 3);
    check(objectId.test(oid));
    entries.push({ oid, subject, root:!parents, target:digest('range', target, page, oid) });
  }
  return { entries, more:fields.length > historySize * 3 };
}

async function historyRange(tree, state, request, signal) {
  const [logPage, scope] = request.logPage.split('@');
  if (logPage.startsWith('c')) {
    // Resolve each endpoint through the same verified graph pages and branch tokens as the picker.
    const [left, right, destination] = logPage.slice(1).split(':');
    const pages = new Map();
    async function resolve(slot, target) {
      if (slot === 'h') {
        check(target === request.history && objectId.test(state.oid));
        return state.oid;
      }
      const page = slot === 'b' ? 0 : Number(slot);
      if (!pages.has(page)) pages.set(page, await graphPage(tree, state, page, signal, 'details', scope));
      const data = pages.get(page);
      check(data.revision === pages.values().next().value.revision);
      const endpoint = slot === 'b' ? data.branches.find(item => !item.current && item.target === target) :
        data.entries.find(item => item.target === target);
      check(endpoint);
      return endpoint.oid;
    }
    return [await resolve(left, request.target), await resolve(right, destination)];
  }
  if (request.logPage.startsWith('f')) {
    const oid = request.logPage.slice(1);
    check(objectId.test(oid) && request.target === digest('file', request.history, oid) && objectId.test(state.oid));
    const base = await historyGit(tree, ['merge-base', oid, state.oid], signal).catch(() => '');
    check(base.trim() === oid);
    const parents = await historyGit(tree, ['rev-list', '--parents', '-1', oid, '--'], signal);
    return parents.trim() === oid ? ['--root', oid] : [oid + '^1', oid];
  }
  if (request.logPage.startsWith('r')) {
    const { entries } = await branchCommits(tree, state, request.logPage.slice(1, 65), Number(request.logPage.slice(65)), signal);
    const entry = entries.find(item => item.target === request.target);
    check(entry);
    return entry.root ? ['--root', entry.oid] : [entry.oid + '^1', entry.oid];
  }
  if (request.logPage.startsWith('g')) {
    const { entries } = await graphPage(tree, state, Number(logPage.slice(1)), signal, 'details', scope);
    const entry = entries.find(item => item.target === request.target);
    check(entry);
    return entry.parents.length ? [entry.oid + '^1', entry.oid] : ['--root', entry.oid];
  }
  if (request.logPage === '') return branchRange(tree, state, request.target, signal);
  const { entries } = await historyPage(tree, state, Number(request.logPage), signal);
  const entry = entries.find(item => item.target === request.target);
  check(entry);
  return entry.root ? ['--root', entry.oid] : [entry.oid + '^1', entry.oid];
}

async function historyDetail(project, request, signal) {
  const tree = await worktree(project, signal);
  const readHead = request.row === undefined ? historyHead : cursorHead;
  const state = await readHead(tree, signal);
  check(historyVersion(tree, state) === request.history);
  if (request.action === 'viewHistoryRefs') {
    const result = await historyRefs(tree, state, signal, true);
    await project.verify();
    return result;
  }
  // Only server-resolved commits and exact file IDs are valid, never caller-supplied refs or paths.
  const range = await historyRange(tree, state, request, signal);
  const args = ['diff-tree', '--no-commit-id', '--find-renames', '--no-ext-diff', '--no-textconv',
    '--no-color', '--ignore-submodules=none', '-r'];
  const raw = await historyGit(tree, [...args, '--raw', '--no-abbrev', '-z', ...range, '--'], signal);
  const fields = raw.split('\0');
  check(fields.pop() === '');
  const files = [];
  const fileTarget = request.logPage.startsWith('c') ? digest(request.target, request.logPage) : request.target;
  let unchangedBlob;
  for (let i = 0; i < fields.length;) {
    const record = fields[i++], state = record.split(' ').at(-1)[0];
    const old = state === 'R' ? fields[i++] : undefined;
    const path = fields[i++];
    const file = historyFile(fileTarget, record, path, old);
    files.push(file);
    if (file.id === request.file) {
      const [, , before, after] = record.split(' ');
      check(objectId.test(before) && objectId.test(after));
      if (before === after) unchangedBlob = after;
    }
  }
  await project.verify();
  if (request.action === 'viewHistoryFiles') return files;
  const file = files.find(item => item.id === request.file);
  check(file);
  const paths = file.old ? [file.old, file.path] : [file.path];
  check(!file.blocked && !paths.some(path => files.some(item => item !== file &&
    [item.path, item.old].some(name => name === path || name?.startsWith(path + '/')))), restricted);
  check(!(await filteredPaths(tree.cwd, paths, signal, true)).size, restricted);
  const sourcePath = file.state === 'D' ? undefined : file.path;
  if (request.action === 'viewHistorySource') {
    check(sourcePath, 'sourceUnavailable');
    const tracked = await historyGit(tree, ['ls-files', '--stage', '-z', '--', sourcePath], signal);
    check(/^100(644|755) [0-9a-f]+ 0\t/.test(tracked) && tracked.slice(tracked.indexOf('\t') + 1) === sourcePath + '\0', 'sourceUnavailable');
    // A later deletion followed by a new file at the same path is not the selected source.
    const commit = range.at(-1);
    if (commit !== state.oid) {
      const base = await historyGit(tree, ['merge-base', commit, state.oid], signal).catch(() => '');
      check(base.trim() === commit, 'sourceUnavailable');
      const removed = await historyGit(tree, ['log', '--no-renames', '--diff-filter=D', '-1', '--format=%H',
        commit + '..' + state.oid, '--', sourcePath], signal);
      check(!removed, 'sourceUnavailable');
    }
    await project.verify();
    check(historyVersion(tree, await readHead(tree, signal)) === request.history);
    return { sourcePath };
  }
  const page = Number(request.page);
  const mode = request.mode ?? 'hunks';
  const key = digest(file.id, mode);
  const info = { sourcePath, oldPath:file.old };
  const hit = request.version && cachedPage(key, request.version, page);
  async function resultForPage(result) {
    if (request.row === undefined) return { ...result, ...info };
    const { removed, line } = diffLine(result, request);
    const revision = removed ? range[0] : range[1];
    check(revision !== '--root');
    const resultLine = await blameLine(tree, request.history, removed ? file.old ?? file.path : file.path,
      line, signal, { revision });
    await project.verify();
    check(historyVersion(tree, await readHead(tree, signal)) === request.history);
    return resultLine;
  }
  if (hit) return resultForPage(hit);
  // Full context comes from the same commit range. Identical blobs (rename or mode only) have no patch.
  const blob = mode === 'full' && unchangedBlob;
  const command = blob ? patchCommand(['cat-file', 'blob', blob]) :
    patchCommand([...args, '-p', ...range], mode, paths);
  const patch = createHash('sha256'), pages = diffPages(page, false, blob ? 'blob' : mode);
  await readPatch(tree.cwd, command, signal, patch, pages, !!blob);
  const version = digest(key, patch.digest('hex'));
  check(!request.version || request.version === version);
  await project.verify();
  check(historyVersion(tree, await readHead(tree, signal)) === request.history);
  return resultForPage(pages.finish(key, version));
}

async function verifyRevert(project, tree, version) {
  const current = await worktree(project);
  check(current.key === tree.key);
  await checkOperation(current, revertMarkers);
  const state = await status(current, undefined, undefined, true);
  check(state.head !== '(detached)', 'detached');
  check(state.oid !== '(initial)' && historyVersion(current, state) === version);
  check(!state.files.some(file => file.conflict), 'operationPending');
  return state;
}

async function checkRevertPaths(tree, oid, base = oid + '^') {
  const unsafe = base === oid + '^' ? 'revertUnsafe' : 'branchUnsafe';
  // Only undo ordinary files. Never overwrite ignored files.
  const raw = await historyGit(tree, ['diff-tree', '--no-commit-id', '--no-renames', '--no-ext-diff',
    '--ignore-submodules=none', '--raw', '-r', '-z', base, oid, '--']);
  if (!raw && base !== oid + '^') return;
  const fields = raw.split('\0');
  check(fields.pop() === '' && fields.length && fields.length % 2 === 0, unsafe);
  const paths = [];
  for (let i = 0; i < fields.length; i += 2) {
    const path = fields[i + 1];
    const modes = /^:(000000|100644|100755) (000000|100644|100755) /.exec(fields[i]);
    check(modes && safePath(path) && !sensitive(path), restricted);
    let current = tree.cwd;
    for (const part of path.split('/')) {
      current = join(current, part);
      const stat = await lstat(current).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (current !== join(tree.cwd, path)) check(!stat || stat.isDirectory(), restricted);
      else if (unsafe === 'branchUnsafe') {
        // Git can carry a staged addition or deletion when the destination already matches it.
        check(!stat || stat.isFile() && stat.nlink === 1, unsafe);
      } else check(modes[2] === '000000' ? !stat : stat?.isFile() && stat.nlink === 1, unsafe);
    }
    paths.push(path);
  }
  // A clean status can omit edits under assume-unchanged or skip-worktree.
  const tracked = await historyGit(tree, ['ls-files', '-v', '-z', '--', ...paths]);
  check(tracked.split('\0').every(record => !record || record.startsWith('H ')), unsafe);
  check(!(await filteredPaths(tree.cwd, paths, undefined, true)).size, restricted);
}

async function localBranches(project, tree, state, signal) {
  const format = '%(refname)%00%(objectname)%00%(if)%(worktreepath)%(then)1%(else)0%(end)%00%(symref)%00%(upstream)';
  const raw = await historyGit(tree, ['for-each-ref', '--sort=refname', '--format=' + format, 'refs/heads/', 'refs/remotes/'], signal);
  const version = historyVersion(tree, state);
  const local = new Map(), tracking = new Map(), remote = [];
  for (const line of raw.split('\n').filter(Boolean)) {
    const [ref, oid, busy, symbolic, upstream] = line.split('\0');
    check(objectId.test(oid) && /^[01]$/.test(busy) && upstream !== undefined);
    const name = ref.replace(/^refs\/(heads|remotes)\//, '');
    if (symbolic || !safePath(name) || /^-|^(HEAD|@)$/.test(name)) continue;
    if (ref.startsWith('refs/remotes/')) {
      remote.push({ name, ref, oid });
      continue;
    }
    const current = name === state.head;
    const item = { name, oid, current, occupied:!current && busy === '1', target:digest(project.version, version, ref, oid) };
    local.set(name, item);
    if (upstream) {
      if (!tracking.has(upstream)) tracking.set(upstream, []);
      tracking.get(upstream).push(item);
    }
  }
  const items = [...local.values()];
  for (const { name, ref, oid } of remote) {
    // Resolve existing tracking relationships before considering a new local name.
    const matches = tracking.get(ref) ?? [];
    const existing = matches.length === 1 ? matches[0] : undefined;
    const checkout = existing?.name ?? name.slice(name.indexOf('/') + 1);
    const unavailable = !existing && (matches.length || !name.includes('/') || local.has(checkout) ||
      /^-|^(HEAD|@)$/.test(checkout));
    items.push({ name, refOid:oid, oid:existing?.oid ?? oid, checkout, create:!existing && !unavailable, unavailable:!!unavailable,
      current:!!existing?.current, occupied:!!existing?.occupied,
      target:digest(project.version, version, ref, oid, existing?.target, checkout) });
  }
  return items;
}

async function graphOperation(project, tree, request, signal) {
  const release = lockRepository(tree);
  try {
    async function inspect() {
      const current = await worktree(project);
      check(current.key === tree.key && project.version === request.projectVersion);
      await checkOperation(current, revertMarkers);
      const state = await status(current, undefined, undefined, true);
      check(state.head !== '(detached)' && objectId.test(state.oid), 'detached');
      check(!state.files.some(file => file.conflict), 'operationPending');
      if (request.action === 'stashChanges') {
        const changes = await changeSnapshot(current, state, signal);
        check(changes.version === request.version);
        const selected = changes.files.filter(file => file.xy !== '.?' || request.untracked === '1');
        check(selected.length && selected.every(file => !file.blocked && (file.stamp || (file.old && !file.changes))), restricted);
        const paths = [...new Set(selected.flatMap(file => file.old ? [file.old, file.path] : [file.path]))];
        check(!(await filteredPaths(tree.cwd, paths, signal, true)).size, restricted);
        return { state };
      }
      const history = historyVersion(current, state);
      check(history === request.version);
      const { branches } = graphSnapshot(current, state, await graphRefs(current, signal, false));
      const source = branches.find(item => item.target === request.target);
      check(source && objectId.test(source.oid));
      if (request.action === 'mergeBranch') {
        check(!source.current && source.oid !== state.oid);
      } else {
        const name = await historyGit(tree, ['check-ref-format', '--branch', request.name], signal)
          .catch(error => { throw new ChangeError('graphInvalidBranch', { cause:error }); });
        check(name.trimEnd() === request.name && !branches.some(b => b.local && b.name === request.name), 'graphInvalidBranch');
      }
      return { state, source };
    }
    const { state, source } = await inspect();
    if (source && (request.action === 'mergeBranch' || request.checkout === '1')) {
      await checkRevertPaths(tree, state.oid, source.oid);
    }
    await inspect();
    check(project.check, 'branchClients');
    project.check();
    if (request.action === 'createBranch') {
      const args = request.checkout === '1' ?
        ['checkout', '--no-track', '--no-overwrite-ignore', '--no-recurse-submodules', '-b', request.name, source.oid, '--'] :
        ['branch', '--no-track', request.name, source.oid];
      await historyGit(tree, args).catch(error => { throw new ChangeError('graphCreateFailed', { cause:error }); });
    } else if (request.action === 'mergeBranch') {
      await git(tree.cwd, ['-c', 'submodule.recurse=false', 'merge', '--no-edit', '--no-autostash',
        '--no-overwrite-ignore', request.noFastForward === '1' ? '--no-ff' : '--ff', '--', source.oid],
        undefined, { localOnly:true, timeout:60000 }).catch(error => { throw new ChangeError('graphMergeFailed', { cause:error }); });
    } else {
      // The panel selects all tracked changes. A pathspec cannot name the old side of a staged rename or deletion.
      const args = ['stash', 'push'];
      if (request.keepIndex === '1') args.push('--keep-index');
      if (request.untracked === '1') args.push('--include-untracked');
      if (request.message.trim()) args.push('-m', request.message);
      await git(tree.cwd, args, undefined, { localOnly:true, timeout:60000 })
        .catch(error => { throw new ChangeError('graphStashFailed', { cause:error }); });
    }
  } finally {
    release();
  }
}

async function editLocalBranch(project, tree, request, signal) {
  const release = lockRepository(tree);
  const rename = request.action === 'renameBranch';
  try {
    async function inspect() {
      const current = await worktree(project, signal);
      check(current.key === tree.key && request.projectVersion === project.version);
      await checkOperation(current, revertMarkers);
      const state = await status(current, signal, undefined, true);
      check(state.head !== '(detached)' && objectId.test(state.oid) && historyVersion(current, state) === request.version);
      check(!state.files.some(file => file.conflict), 'operationPending');
      const branches = await localBranches(project, current, state, signal);
      const target = branches.find(item => item.checkout === undefined && item.target === request.target);
      check(target && (rename || !target.current));
      check(!target.occupied, 'branchOccupied');
      if (target.current) {
        // A forced checkout can put the current branch in more than one worktree.
        const trees = await historyGit(current, ['worktree', 'list', '--porcelain', '-z'], signal);
        check(trees.split('\0').filter(line => line === 'branch refs/heads/' + target.name).length === 1, 'branchOccupied');
      }
      if (rename) check(!branches.some(item => item.checkout === undefined && item.name === request.name), 'graphBranchExists');
      return target.name;
    }
    const name = await inspect();
    if (rename) {
      const checked = await historyGit(tree, ['check-ref-format', '--branch', request.name], signal)
        .catch(error => { throw new ChangeError('graphInvalidBranch', { cause:error }); });
      check(checked.trimEnd() === request.name, 'graphInvalidBranch');
    }
    check(await inspect() === name);
    check(project.check, 'branchClients');
    project.check();
    const args = rename ? ['branch', '-m', '--', name, request.name] : ['branch', '-d', '--', name];
    await historyGit(tree, args).catch(error => { throw new ChangeError(rename ? 'graphRenameFailed' : 'graphDeleteFailed', { cause:error }); });
    return rename ? { refId:digest('graph-ref', 'refs/heads/' + request.name) } : {};
  } finally { release(); }
}

async function switchBranch(project, tree, request) {
  const release = lockRepository(tree);
  try {
    async function inspect() {
      const current = await worktree(project);
      check(current.key === tree.key && request.projectVersion === project.version);
      await checkOperation(tree, revertMarkers);
      const state = await status(tree, undefined, undefined, true);
      check(objectId.test(state.oid) && historyVersion(tree, state) === request.version);
      check(!state.files.some(file => file.conflict), 'operationPending');
      const target = (await localBranches(project, tree, state)).find(item => item.target === request.target);
      check(target && !target.current && !target.unavailable);
      check(!target.occupied, 'branchOccupied');
      const name = target.checkout ?? target.name;
      const ref = target.create ? 'refs/remotes/' + target.name : 'refs/heads/' + name;
      if (target.create) {
        const remote = target.name.split('/')[0];
        const mapping = await historyGit(tree, ['config', '--null', '--get-all', 'remote.' + remote + '.fetch']).catch(() => '');
        const expected = ['refs/heads/*:refs/remotes/' + remote + '/*', 'refs/heads/' + name + ':' + ref];
        check(mapping.split('\0').some(value => expected.includes(value.replace(/^\+/, ''))), 'branchMapping');
        await historyGit(tree, ['check-ref-format', '--branch', name]);
      } else {
        // Only a verified local branch is accepted. Never guess a remote or overwrite ignored files.
        const resolved = await historyGit(tree, ['rev-parse', '--symbolic-full-name', '--verify', '--end-of-options', name]);
        check(resolved.trimEnd() === ref);
      }
      const oid = (await historyGit(tree, ['rev-parse', '--verify', '--end-of-options', ref])).trim();
      check(target.oid === oid);
      return { state, target, oid, name, ref };
    }
    const { state, target, oid, name, ref } = await inspect();
    await checkRevertPaths(tree, state.oid, oid);
    check((await inspect()).oid === oid);
    check(project.check, 'branchClients');
    project.check();
    const args = target.create ? ['--track', '-b', name, ref] : [name];
    await historyGit(tree, ['checkout', '--no-guess', '--no-overwrite-ignore', '--no-recurse-submodules', ...args, '--'])
      .catch(error => { throw new ChangeError('branchUnsafe', { cause:error }); });
    const result = await status(tree, undefined, undefined, true);
    check(result.head === name && result.oid === oid);
    if (target.create) check(result.upstream === target.name, 'branchTrackingFailed');
  } finally {
    release();
  }
}

// Only HEAD is eligible. The preview is local and binds the confirmation to this checkout,
// its index and tracking refs. It never exposes remote addresses to the client.
async function undoSnapshot(project, tree, request, locked = false, signal) {
  const current = await worktree(project, signal);
  check(current.key === tree.key && project.version === request.projectVersion);
  await checkOperation(tree, locked ? ['BISECT_START'] : revertMarkers);
  const state = await status(tree, signal, undefined, true);
  const { head, oid, upstream, counts } = state;
  check(head !== '(detached)' && oid === request.oid && historyVersion(tree, state) === request.version);
  check(!state.files.some(file => file.conflict), 'operationPending');
  const local = args => historyGit(tree, args, signal);
  const branch = 'refs/heads/' + head;
  check((await local(['symbolic-ref', '--no-recurse', 'HEAD'])).trimEnd() === branch);
  // A graft can hide a parent, just like a shallow boundary.
  await checkOperation({ gitDir:tree.common }, ['info/grafts']);
  const trees = await local(['worktree', 'list', '--porcelain', '-z']);
  check(trees.split('\0').filter(line => line === 'branch ' + branch).length === 1, 'undoUnknown');
  check((await local(['rev-parse', '--is-shallow-repository'])).trim() === 'false', 'undoUnknown');
  const { entries } = await historyPage(tree, state, 0, signal);
  const entry = entries[0];
  check(entry?.oid === oid && entry.singleParent, 'revertParent');
  const parent = (await local(['rev-parse', '--verify', oid + '^'])).trim();
  check(objectId.test(parent));
  const index = await indexStat(join(tree.gitDir, 'index'));
  check(index, 'staleIndex');
  check((await local(['ls-files', '-v', '-z'])).split('\0').every(row => !row || row.startsWith('H ')), 'undoDirty');
  check(upstream && counts, 'undoUnknown');
  check(counts.ahead, 'undoShared');
  check(!counts.behind, 'undoUnknown');
  const tracking = 'refs/remotes/' + upstream;
  check((await local(['for-each-ref', '--format=%(upstream)', branch])).trimEnd() === tracking, 'undoUnknown');
  const refs = await local(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', 'refs/remotes/']);
  const tip = refs.split('\n').find(row => row.startsWith(tracking + '\0') && row.endsWith('\0'))?.split('\0')[1];
  check(objectId.test(tip), 'undoUnknown');
  const remotes = await undoRemotes(local, head, upstream).catch(error => { throw new ChangeError('undoUnknown', { cause:error }); });
  check(remotes, 'undoUnknown');
  await local(['merge-base', '--is-ancestor', tip, parent]).catch(error => { throw new ChangeError('undoUnknown', { cause:error }); });
  check(!(await local(['for-each-ref', '--contains=' + oid, '--format=%(refname)', 'refs/remotes/'])), 'undoShared');
  const proof = digest(request.version, project.version, refs, remotes, ...[index.dev, index.ino, index.ctimeNs, index.size].map(String));
  return { branch, parent, message:entry.message, proof, remotes, tracking, tip };
}

async function verifyPublishedRefs(tree, { remotes, tip }, oid) {
  const tips = new Set();
  for (const { name, merge } of remotes) {
    const raw = await git(tree.cwd, ['ls-remote', '--', name], undefined, { timeout:15000, readRemote:true })
      .catch(error => { throw new ChangeError('undoUnknown', { cause:error }); });
    let tracked = false;
    for (const row of raw.trimEnd().split('\n')) {
      if (!row) continue;
      const [id, ref] = row.split('\t');
      check(objectId.test(id) && ref, 'undoUnknown');
      check(id !== oid, 'undoShared');
      if (ref === merge) {
        check(id === tip, 'undoUnknown');
        tracked = true;
      }
      tips.add(id);
    }
    check(!merge || tracked, 'undoUnknown');
  }
  // A remote can already contain HEAD on another branch. Unknown objects cannot
  // prove non-reachability, and the check must never lazily fetch them.
  const input = [oid, ...[...tips].map(id => '^' + id)].join('\n') + '\n';
  const unique = await git(tree.cwd, ['rev-list', '--max-count=1', '--stdin'], undefined, { input, localOnly:true })
    .catch(error => { throw new ChangeError('undoUnknown', { cause:error }); });
  check(unique.trim() === oid, 'undoShared');
}

async function undoCommit(project, tree, request) {
  const release = lockRepository(tree);
  try {
    const before = await undoSnapshot(project, tree, request);
    check(before.proof === request.proof);
    check(project.check, 'branchClients');
    project.check();
    await verifyPublishedRefs(tree, before, request.oid);
    const lock = join(tree.gitDir, 'index.lock');
    const handle = await open(lock, 'wx', 0o600);
    try {
      const next = await undoSnapshot(project, tree, request, true);
      check(next.proof === before.proof && next.parent === before.parent);
      await checkOperation(tree, ['BISECT_START']);
      check((await historyGit(tree, ['symbolic-ref', '--no-recurse', 'HEAD'])).trimEnd() === next.branch);
      await project.verify();
      project.check();
      // Soft undo: compare and swap only the verified branch, keeping the index
      // and working files byte-for-byte intact. Git records the move in the reflog.
      const input = 'verify ' + next.tracking + ' ' + next.tip + '\n' +
        'update ' + next.branch + ' ' + next.parent + ' ' + request.oid + '\n';
      await git(tree.cwd, ['update-ref', '--no-deref', '-m', 'undo: keep changes staged', '--stdin'], undefined, { input, localOnly:true });
      return { message:next.message };
    } finally {
      await handle.close();
      await unlink(lock);
    }
  } finally {
    release();
  }
}

async function revertCommit(project, tree, { version, oid, page }) {
  const release = lockRepository(tree);
  try {
    const state = await verifyRevert(project, tree, version);
    // Validate membership against the same checkout and immutable HEAD, not an arbitrary object name.
    const { entries } = await historyPage(tree, state, Number(page));
    check(entries.some(entry => entry.oid === oid && entry.singleParent), 'revertUnsafe');
    await checkRevertPaths(tree, oid);
    await verifyRevert(project, tree, version);
    check(project.check, 'branchClients');
    project.check();
    try {
      await git(tree.cwd, ['-c', 'submodule.recurse=false', '-c', 'merge.renames=false',
        'revert', '--no-edit', '--no-rerere-autoupdate', oid], undefined, { localOnly:true, timeout:60000 });
    } catch (error) {
      throw new ChangeError('revertFailed', { cause:error });
    }
  } finally {
    release();
  }
}

// App fetches deliberately leave FETCH_HEAD untouched. Keep their successful completion
// time scoped to this checkout, alongside the timestamp from an external Git fetch.
const fetchTimes = new Map();
export async function lastFetch(tree) {
  const info = await lstat(join(tree.gitDir, 'FETCH_HEAD')).catch(() => null);
  const disk = info?.isFile() && info.size ? info.mtimeMs : 0;
  return Math.max(disk, fetchTimes.get(tree.key) ?? 0) || undefined;
}

export async function checkRebaseAdditions(tree, paths) {
  const directories = new Set();
  for (const path of paths) {
    check(safePath(path), restricted);
    let current = tree.cwd;
    const destination = join(current, path);
    for (const part of path.split('/')) {
      current = join(current, part);
      if (directories.has(current)) continue;
      const stat = await lstat(current).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (!stat) break;
      check(current !== destination && stat.isDirectory(), 'rebaseObstructed');
      directories.add(current);
    }
  }
}

async function githubOperation(project, tree, request, signal) {
  const write = request.action === 'publishGitHub';
  check(!writing.has(tree.common), 'repositoryBusy');
  const release = write && lockRepository(tree);
  const local = args => git(tree.cwd, args, undefined, { signal, localOnly:true });
  const network = (args, github) => git(tree.cwd, args, undefined, { github, timeout:30000 });
  async function inspect(bound = false) {
    const current = await worktree(project, signal);
    check(current.key === tree.key && !current.prefix);
    await checkOperation(current);
    const state = await status(current, signal, undefined, true);
    check(state.head !== '(detached)' && state.head !== 'HEAD', 'detached');
    check(objectId.test(state.oid), 'githubNoCommit');
    check(historyVersion(current, state) === request.version);
    check(!state.files.some(file => file.conflict), 'operationPending');
    check(await local(['remote']) === (bound ? 'origin\n' : ''), 'remoteChanged');
    return { tree:current, state };
  }
  try {
    await inspect();
    if (!write) {
      const { login, proof } = await githubAccount(request, signal);
      await inspect();
      return { login, proof, name:basename(tree.root) };
    }
    await publishGitHub(request, local, network, inspect);
    return {};
  } catch (error) {
    if (error instanceof TargetError) throw new ChangeError(error.message, { cause:error });
    throw error;
  } finally {
    if (release) release();
  }
}

async function remoteOperation(project, tree, request) {
  const release = lockRepository(tree);
  try {
    await runRemote(request, async args => {
      if (request.action === 'pullBranch' || request.action === 'pullRebase') {
        check(project.check, 'branchClients');
        project.check();
      }
      const result = await git(tree.cwd, args, undefined, { timeout:30000,
        localOnly:!args.includes('push') && !['fetch', 'ls-remote'].includes(args[0]) });
      if (args[0] === 'fetch') {
        fetchTimes.set(tree.repoKey, Date.now());
        if (fetchTimes.size > 512) fetchTimes.delete(fetchTimes.keys().next().value);
      }
      return result;
    }, async () => {
      const current = await worktree(project);
      check(tree.key === current.key);
      if (request.action !== 'fetchRemote') await checkOperation(current);
      const state = await status(current, undefined, undefined, true);
      check(state.head !== '(detached)', 'detached');
      if (request.action !== 'fetchRemote') check(!state.files.some(file => file.conflict), 'operationPending');
      return { tree:current, state };
    }, paths => checkRebaseAdditions(tree, paths));
  } catch (error) {
    if (error instanceof ChangeError) throw error;
    if (error instanceof TargetError) throw new ChangeError(error.message, { cause:error });
    if (error.message === 'branchClients') throw new ChangeError(error.message, { cause:error });
    if (request.action === 'pullRebase') {
      for (const marker of ['rebase-merge', 'rebase-apply']) {
        if (await lstat(join(tree.gitDir, marker)).catch(() => null)) throw new ChangeError('rebaseStopped', { cause:error });
      }
      throw new ChangeError('rebaseFailed', { cause:error });
    }
    if (request.action === 'pullBranch') throw new ChangeError('pullFailed', { cause:error });
    if (request.action === 'pushBranch') throw new ChangeError('pushFailed', { cause:error });
    throw new ChangeError('remoteFailed', { cause:error });
  } finally {
    release();
  }
}

async function viewDiff(project, request, signal) {
  const page = Number(request.page);
  check(Number.isSafeInteger(page) && page >= 0 && String(page) === request.page &&
    (request.version ? /^[0-9a-f]{64}$/.test(request.version) : page === 0), 'invalidRequest');
  check(previews < 4, 'previewBusy');
  previews++;
  try {
    const tree = await worktree(project, signal);
    const { file, detail, state } = await selection(tree, request, signal);
    signal.throwIfAborted();
    if (!detail.hit && request.row === undefined) {
      const current = await worktree(project, signal);
      check(current.key === tree.key && (await status(current, signal)).files.some(item => item.id === file.id));
    }
    if (request.stamp) check((await fileVersion(tree, file)).stamp === request.stamp);
    signal.throwIfAborted();
    await project.verify();
    const result = detail.hit || detail.pages.finish(detail.key, detail.version, page);
    if (request.row !== undefined) {
      const blame = await changeLine(tree, state, file, request, result, signal);
      await cursorStatus(tree, request, signal);
      if (request.stamp) check((await fileVersion(tree, file)).stamp === request.stamp);
      await project.verify();
      return blame;
    }
    const sourcePath = deleted(file) || (request.side === 'staged' && file.xy[0] === 'D') ? undefined : file.path;
    return { ...result, sourcePath };
  } finally {
    previews--;
  }
}

export async function projectChanges(project, request, signal = new AbortController().signal, observe) {
  try {
    const { action } = request;
    check(project && request.id === String(project.id) && changeActions.has(action), 'invalidProject');
    if (project.git?.scoped) check(action === 'viewChanges' || action === 'viewDiff', 'gitRootRequired');
    const keys = ['id', 'action'];
    if (conflictActions.has(action)) {
      keys.push('projectVersion', 'version');
      if (action.endsWith('Conflict')) keys.push('file');
      if (action === 'saveConflict') keys.push('text');
    }
    if ((action === 'viewHistoryDiff' || action === 'viewDiff') && Object.hasOwn(request, 'mode')) {
      keys.push('mode');
      if (Object.hasOwn(request, 'row')) {
        check(!project.git?.scoped, 'gitRootRequired');
        check(/^(0|[1-9]\d{0,2})$/.test(request.row) && request.version && /^[0-9a-f]{64}$/.test(request.history), 'invalidRequest');
        keys.push('row');
        if (action === 'viewDiff') keys.push('history', 'path', 'old');
      }
      check(request.side !== 'conflict' && ['hunks', 'full'].includes(request.mode), 'invalidRequest');
    }
    if (action === 'createBranch' || action === 'mergeBranch' || action === 'stashChanges') {
      keys.push('projectVersion', 'version');
      check(request.projectVersion === project.version && /^[0-9a-f]{64}$/.test(request.version));
      if (action === 'stashChanges') {
        keys.push('message', 'keepIndex', 'untracked');
        check(/^[01]$/.test(request.keepIndex) && /^[01]$/.test(request.untracked) && typeof request.message === 'string' &&
          !request.message.includes('\0'), 'invalidRequest');
      } else {
        keys.push('target');
        check(/^[0-9a-f]{64}$/.test(request.target), 'invalidRequest');
        if (action === 'createBranch') {
          keys.push('checkout');
          check(/^[01]$/.test(request.checkout), 'graphInvalidBranch');
        } else {
          keys.push('noFastForward');
          check(/^[01]$/.test(request.noFastForward), 'invalidRequest');
        }
      }
    }
    if (action === 'createBranch' || action === 'renameBranch') {
      keys.push('name');
      check(typeof request.name === 'string' && !!request.name &&
        !/^-|^(HEAD|@)$|[\0\r\n]/.test(request.name), 'graphInvalidBranch');
    }
    if (action === 'switchBranch' || action === 'viewBranches' || action === 'renameBranch' || action === 'deleteBranch') {
      keys.push('version', 'projectVersion');
      check(request.projectVersion === project.version && /^[a-f0-9]{64}$/.test(request.version));
      if (action !== 'viewBranches') {
        keys.push('target');
        check(/^[a-f0-9]{64}$/.test(request.target), 'invalidRequest');
      }
    }
    if (action === 'viewUndo' || action === 'undoCommit') {
      keys.push('version', 'projectVersion', 'oid');
      check(objectId.test(request.oid) && /^[a-f0-9]{64}$/.test(request.version), 'invalidRequest');
      if (action === 'undoCommit') {
        keys.push('proof', 'verifyRemotes');
        check(request.verifyRemotes === '1' && /^[a-f0-9]{64}$/.test(request.proof), 'invalidRequest');
      }
    }
    if (action === 'viewChanges' && Object.hasOwn(request, 'version')) keys.push('version');
    if (action === 'viewGitHub' || action === 'publishGitHub') {
      keys.push('projectVersion', 'version');
      check(request.projectVersion === project.version && /^[a-f0-9]{64}$/.test(request.version));
      if (action === 'publishGitHub') keys.push('name', 'visibility', 'login', 'proof');
    }
    if (remoteActions.has(action)) keys.push('remote', 'version');
    if (action === 'commitStaged') keys.push('message', 'version');
    if (action === 'viewLineBlame') {
      keys.push('version', 'path', 'old', 'line', 'text');
      check(/^[0-9a-f]{64}$/.test(request.version) && /^[1-9]\d{0,8}$/.test(request.line) &&
        typeof request.text === 'string' && !/[\0\uD800-\uDFFF]/u.test(request.text), 'invalidRequest');
    }
    if (action === 'viewFileHistory') {
      keys.push('version', 'path', 'before');
      check(/^[0-9a-f]{64}$/.test(request.version) && (!request.before || objectId.test(request.before)), 'invalidRequest');
    }
    if (action === 'viewHistory' || action === 'viewGraph' || action === 'revertCommit') {
      keys.push('version', 'page');
      check(/^[0-9a-f]{64}$/.test(request.version) && /^(0|[1-9]\d{0,5})$/.test(request.page), 'invalidRequest');
      if (action === 'viewGraph' && Object.hasOwn(request, 'scope')) {
        keys.push('scope');
        check(!Object.hasOwn(request, 'target') && graphScope.test(request.scope), 'invalidRequest');
      }
      if (action === 'viewGraph' && request.scan === '1') keys.push('scan');
      else if (action === 'viewGraph' && Object.hasOwn(request, 'target')) {
        keys.push('target');
        check(/^[0-9a-f]{64}$/.test(request.target), 'invalidRequest');
      }
      if (action === 'revertCommit') {
        keys.push('oid');
        check(objectId.test(request.oid), 'invalidRequest');
      }
    }
    if (['viewHistoryRefs', 'viewHistoryFiles', 'viewHistoryDiff', 'viewHistorySource'].includes(action)) {
      keys.push('history');
      check(/^[0-9a-f]{64}$/.test(request.history), 'invalidRequest');
      if (action !== 'viewHistoryRefs') {
        keys.push('target', 'logPage');
        check(/^[0-9a-f]{64}$/.test(request.target) && /^(|(?:r[0-9a-f]{64})?(?:0|[1-9]\d{0,5})|(?:g(?:0|[1-9]\d{0,5})|c(?:(?:[hb]|0|[1-9]\d{0,5}):){2}[0-9a-f]{64})(?:@[td][al](?:[0-9a-f]{64})?)?|f[0-9a-f]{40}(?:[0-9a-f]{24})?)$/.test(request.logPage), 'invalidRequest');
      }
      if (action === 'viewHistorySource') {
        keys.push('file');
        check(/^[0-9a-f]{64}$/.test(request.file), 'invalidRequest');
      }
      if (action === 'viewHistoryDiff') {
        keys.push('file', 'version', 'page');
        check(/^[0-9a-f]{64}$/.test(request.file) && /^(0|[1-9]\d{0,8})$/.test(request.page) &&
          (request.version ? /^[0-9a-f]{64}$/.test(request.version) : request.page === '0'), 'invalidRequest');
      }
      check(Object.keys(request).length === keys.length && keys.every(k => typeof request[k] === 'string'), 'invalidRequest');
      if (action !== 'viewHistoryDiff') return await historyDetail(project, request, signal);
      check(previews < 4, 'previewBusy');
      previews++;
      try { return await historyDetail(project, request, signal); }
      finally { previews--; }
    }
    if (action === 'viewDiff') keys.push('file', 'side', 'stamp', 'version', 'page');
    if (['stageFile', 'unstageFile', 'restoreFile'].includes(action)) keys.push('file', 'side', 'version');
    const restore = action === 'restoreFile' || action === 'restoreGroup';
    if (restore) keys.push('projectVersion');
    if (restore && Object.hasOwn(request, 'trashCount')) keys.push('trashCount');
    if (action === 'stageGroup' || action === 'unstageGroup' || action === 'restoreGroup') keys.push('side', 'version');
    if (action === 'stageDirectory' || action === 'unstageDirectory') keys.push('side', 'version', 'file', 'depth');
    check(Object.keys(request).length === keys.length && keys.every(k => typeof request[k] === 'string'), 'invalidRequest');
    if (action === 'viewDiff') return await viewDiff(project, request, signal);
    const tree = await worktree(project, signal);
    if (conflictActions.has(action)) return await conflictOperation(project, tree, request, signal);
    if (action === 'viewGitHub' || action === 'publishGitHub') return await githubOperation(project, tree, request, signal);
    if (action === 'viewUndo') {
      const { proof } = await undoSnapshot(project, tree, request, false, signal);
      return { proof };
    }
    if (action === 'undoCommit') return await undoCommit(project, tree, request);
    if (action === 'viewGraph') {
      const state = await historyHead(tree, signal);
      check(historyVersion(tree, state) === request.version);
      const result = request.target ?
        await branchCommits(tree, state, request.target, Number(request.page), signal) :
        await graphPage(tree, state, Number(request.page), signal, request.scan ? 'scan' : 'page', request.scope);
      await project.verify();
      return result;
    }
    if (action === 'viewBranches') {
      const state = await status(tree, signal, undefined, true);
      check(historyVersion(tree, state) === request.version);
      const branches = await localBranches(project, tree, state, signal);
      await project.verify();
      return branches.map(({ oid, refOid = oid, ...branch }) => ({ ...branch, refOid }));
    }
    if (action === 'createBranch' || action === 'mergeBranch' || action === 'stashChanges') {
      await graphOperation(project, tree, request, signal);
      return {};
    }
    if (action === 'renameBranch' || action === 'deleteBranch') return await editLocalBranch(project, tree, request, signal);
    if (action === 'switchBranch') {
      await switchBranch(project, tree, request);
      return {};
    }
    if (action === 'viewHistory') return await viewHistory(project, tree, request, signal);
    if (action === 'viewLineBlame') return await viewLineBlame(project, tree, request, signal);
    if (action === 'viewFileHistory') return await viewFileHistory(project, tree, request, signal);
    if (action === 'revertCommit') {
      await revertCommit(project, tree, request);
      return {};
    }
    if (remoteActions.has(action)) {
      await remoteOperation(project, tree, request);
      return {};
    }
    if (action === 'commitStaged') {
      await commitStaged(project, tree, request);
      return {};
    }
    if (action === 'viewChanges') {
      observe?.(tree);
      check(!writing.has(tree.common), 'repositoryBusy');
      const report = project.beginRead();
      const state = await status(tree, signal, undefined, true);
      const result = await changeList(tree, state, request.version, signal);
      const counts = await summary(tree, state, signal);
      if (result.files) await project.verify();
      signal.throwIfAborted();
      check(!writing.has(tree.common), 'repositoryBusy');
      await report(counts);
      if (!result.files) return result;
      return { ...result, history:tree.prefix ? '' : historyVersion(tree, state), hash:state.oid === '(initial)' ? '' : state.oid.slice(0, 7) };
    }
    if (restore) return await restoreChanges(project, tree, request, signal);
    await changeIndex(project, tree, request, signal);
    return {};
  } catch (error) {
    if (error instanceof ChangeError || error.message === 'branchClients' || ['restoreDrafts', 'binaryFile', 'diskChanged', 'protectedFile', 'branchDrafts'].includes(error.message)) throw new ChangeError(error.message, { cause:error });
    if (error.code === 'EEXIST') throw new ChangeError('indexLocked');
    throw new ChangeError('gitFailed', { cause:error });
  }
}
