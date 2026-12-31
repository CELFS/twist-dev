import { lstat, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { plainFile } from '../directories.ts';
import { projectFiles } from '../files.ts';
import { ChangeError, check, git, lockRepository, safePath, sensitive, worktree, status, changeSnapshot,
  filteredPaths, changeIndex, checkRebaseAdditions } from './changes.mjs';

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const local = (tree, args, signal) => git(tree.cwd, args, undefined, { signal, localOnly:true });
const exists = path => lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
export const conflictActions = new Set(['viewConflict', 'saveConflict', 'stageConflict', 'continueRebase', 'abortRebase']);

// Only ordinary stopped picks can be resumed here. Never run an interactive todo or an autostash.
export async function operationState(tree, state) {
  if (tree.prefix || (state.head !== '(detached)' && !state.files.some(file => file.conflict))) return;
  const dir = join(tree.gitDir, 'rebase-merge');
  const marker = await exists(dir);
  if (!marker) {
    if (await exists(join(tree.gitDir, 'rebase-apply'))) return { rebase:true };
    const heads = [];
    for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
      const path = join(tree.gitDir, name);
      if (await exists(path)) heads.push([name, await plainFile(path)]);
    }
    return { heads };
  }
  check(marker.isDirectory(), 'protectedFile');
  const read = async name => (await plainFile(join(dir, name))).trimEnd();
  const [ref, original, onto, pick, todo, done] = await Promise.all(
    ['head-name', 'orig-head', 'onto', 'stopped-sha', 'git-rebase-todo', 'done'].map(read)
  ).catch(() => []);
  if (!ref?.startsWith('refs/heads/') || ![original, onto, pick].every(value => oid.test(value)) ||
      !done || ![done, todo].every(text => text.split('\n').every(line => !line || /^pick [a-f0-9]+(?: |$)/.test(line))))
    return { rebase:true };
  for (const name of ['autostash', 'update-refs', 'amend']) {
    if (await exists(join(dir, name))) return { rebase:true };
  }
  return { rebase:true, ref, original, onto, pick, todo, done, started:marker.birthtimeMs };
}

async function verifyPick(tree, operation, signal) {
  const { ref, original, pick } = operation;
  check((await local(tree, ['rev-parse', '--verify', ref], signal)).trim() === original &&
    (await local(tree, ['rev-parse', '--verify', 'REBASE_HEAD'], signal)).trim() === pick);
}

async function inspect(project, tree, request, signal) {
  check(project.version === request.projectVersion);
  const current = await worktree(project, signal);
  check(current.key === tree.key);
  const state = await status(current, signal, undefined, true);
  const snapshot = await changeSnapshot(current, state, signal);
  check(snapshot.version === request.version);
  return { state, snapshot };
}

export async function conflictSelection(project, tree, request, signal) {
  const { state, snapshot } = await inspect(project, tree, request, signal);
  const file = state.files.find(item => item.conflict && item.id === request.file);
  check(file && !file.blocked && !file.partial && !tree.prefix);
  if (snapshot.rebase) {
    check(state.head === '(detached)' && snapshot.rebase.pick, 'rebaseTerminal');
    const operation = await operationState(tree, state);
    check(operation.pick === snapshot.rebase.pick);
    await verifyPick(tree, operation, signal);
  } else check(state.head !== '(detached)', 'detached');
  check(['UU', 'AA'].includes(file.xy) && file.blobs.slice(1).every(value => oid.test(value) && !/^0+$/.test(value)),
    'conflictUnsupported');
  check(!(await filteredPaths(tree.cwd, [file.path], signal, true)).size, 'protectedFile');
  const disk = await projectFiles(project, { action:'read', path:file.path, version:'' }, signal);
  const sides = await Promise.all(file.blobs.slice(1).map(async blob => {
    const text = await local(tree, ['cat-file', 'blob', blob], signal).catch(error => {
      if (error instanceof TypeError) throw new ChangeError('binaryFile');
      throw error;
    });
    check(!text.includes('\0'), 'binaryFile');
    return text;
  }));
  if (request.action === 'stageConflict') {
    const attr = await local(tree, ['check-attr', '-z', 'conflict-marker-size', '--', file.path], signal);
    const size = Number(attr.split('\0')[2]);
    check(!disk.text.split(/\r?\n/).some(line => {
      const marker = /^(<+|>+|=+|\|+)(?:\s|$)/.exec(line);
      return marker && (marker[1].length >= 7 || marker[1].length === size);
    }), 'unresolvedMarkers');
  }
  return { file, disk, sides, oid:state.oid };
}

async function resolveConflict(project, tree, request, signal) {
  const { file, disk, sides } = await conflictSelection(project, tree, request, signal);
  if (request.action === 'viewConflict') {
    await inspect(project, tree, request, signal);
    return { ours:sides[0], theirs:sides[1], text:disk.text };
  }
  check(project.guardRestore, 'branchClients');
  await project.guardRestore([file.path], async verify => {
    if (request.action === 'stageConflict') return changeIndex({ ...project, check:verify }, tree, request, signal);
    const release = lockRepository(tree);
    try {
      const path = join(tree.gitDir, 'index.lock');
      const lock = await open(path, 'wx', 0o600);
      try {
        await lock.close();
        await projectFiles({ ...project, async verify() {
          await inspect(project, tree, request, signal);
          verify();
        } }, { action:'save', path:file.path, version:disk.version, text:request.text }, signal);
      } finally { await unlink(path); }
    } finally { release(); }
  });
  return {};
}

async function resume(project, tree, request, signal) {
  const abort = request.action === 'abortRebase';
  const { state } = await inspect(project, tree, request, signal);
  const operation = await operationState(tree, state);
  check(operation?.pick && state.head === '(detached)' && project.check);
  const { original, todo } = operation;
  check(!state.files.some(file => (file.changes && file.xy !== '.?') || file.partial || file.blocked), 'rebaseDirty');
  if (!abort) check(!state.files.some(file => file.conflict), 'operationPending');
  const run = args => local(tree, args, signal);
  const verify = async () => {
    await inspect(project, tree, request, signal);
    await verifyPick(tree, operation, signal);
    for (const name of ['index.lock', 'BISECT_START', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer']) {
      check(!await exists(join(tree.gitDir, name)), 'operationPending');
    }
    project.check();
  };
  // Git reset on abort can overwrite ignored files. Check every addition, including previous staged deletions.
  const revisions = abort ? [[state.oid, original]] :
    todo.split('\n').filter(Boolean).map(line => line.split(' ')[1]).map(id => [id + '^', id]);
  const additions = new Set();
  for (const [base, tip] of revisions) {
    const raw = await run(['diff-tree', '-r', '-z', '--no-renames', '--diff-filter=A', '--name-only', base, tip, '--']);
    for (const path of raw.split('\0').filter(Boolean)) additions.add(path);
  }
  if (abort) for (const file of state.files) if (file.xy.startsWith('D')) additions.add(file.path);
  const paths = [...additions];
  check(paths.every(path => safePath(path) && !sensitive(path)), 'protectedFile');
  const tracked = paths.length && await run(['ls-files', '-z', '--', ...paths]);
  const known = new Set(tracked ? tracked.split('\0') : []);
  await checkRebaseAdditions(tree, paths.filter(path => !known.has(path)));
  await verify();
  try {
    await git(tree.cwd, ['-c', 'submodule.recurse=false', '-c', 'rebase.updateRefs=false', '-c', 'core.editor=true',
      'rebase', abort ? '--abort' : '--continue'], undefined, { localOnly:true, timeout:30000 });
  } catch (error) {
    if (!abort && await exists(join(tree.gitDir, 'rebase-merge'))) throw new ChangeError('rebaseStopped', { cause:error });
    throw new ChangeError('rebaseFailed', { cause:error });
  }
  return {};
}

export async function conflictOperation(project, tree, request, signal) {
  if (request.file !== undefined) return resolveConflict(project, tree, request, signal);
  const release = lockRepository(tree);
  try { return await resume(project, tree, request, signal); }
  finally { release(); }
}
