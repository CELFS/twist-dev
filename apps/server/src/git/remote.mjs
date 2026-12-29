import { hash } from 'node:crypto';

export const remoteActions = new Set(['fetchRemote', 'pullBranch', 'pushBranch']);
remoteActions.add('publishBranch');

export class TargetError extends Error {}
function requireTarget(condition, message = 'remoteChanged') {
  if (!condition) throw new TargetError(message);
}

async function config(git, key) {
  try {
    const values = (await git(['config', '--null', '--get-all', key])).split('\0');
    values.pop();
    return values;
  } catch (error) {
    if (error.code === 1) return [];
    throw error;
  }
}

async function endpoint(git, name, localRead = false) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(name) || name.includes('..') || name.endsWith('.')) return;
  const read = async flags => (await git(['remote', 'get-url', ...flags, '--all', '--', name])).trimEnd();
  const url = await read([]);
  const local = localRead && /^(?:file:\/\/)?\/(?!\/)/.test(url);
  if (/[\r\n]/.test(url) || !local && !/^(https?:\/\/|ssh:\/\/|(?:[\w.-]+@)?[\w.-]+:(?!:|\/\/))/.test(url)) return;
  return { url, push:await read(['--push']) === url };
}

export async function undoRemotes(git, head, upstream) {
  const names = (await git(['remote'])).trimEnd().split('\n').filter(Boolean);
  const remote = await config(git, 'branch.' + head + '.remote');
  const merge = await config(git, 'branch.' + head + '.merge');
  requireTarget(remote.length === 1 && names.includes(remote[0]) && merge.length === 1 &&
    merge[0].startsWith('refs/heads/') && upstream === remote[0] + '/' + merge[0].slice(11));
  const result = [];
  for (const name of names) {
    const address = await endpoint(git, name, true);
    requireTarget(address?.push && !(await config(git, 'remote.' + name + '.vcs')).length &&
      !(await config(git, 'remote.' + name + '.uploadpack')).length);
    result.push({ name, url:address.url, merge:name === remote[0] ? merge[0] : undefined });
  }
  return result;
}

// 只把名称和校验值交给页面，不返回仓库地址或 Git 输出。
export async function remoteState(tree, state, git) {
  const { head, oid } = state;
  const names = (await git(['remote'])).trimEnd().split('\n').filter(Boolean);
  const [remotes, merges] = await Promise.all(['remote', 'merge'].map(key => config(git, 'branch.' + head + '.' + key)));
  const branch = head !== '(detached)' && oid !== '(initial)';
  const tracked = branch && remotes.length === 1 && merges.length === 1 && merges[0].startsWith('refs/heads/');
  const targets = await Promise.all(names.map(async name => {
    const address = await endpoint(git, name);
    if (!address) return { name };
    const upstream = tracked && name === remotes[0] ? merges[0].slice(11) : '';
    const counts = upstream && state.upstream === name + '/' + upstream ? state.counts : undefined;
    const { url, push } = address;
    const publish = branch && !remotes.length && !merges.length && push;
    const version = hash('sha256', JSON.stringify([tree.key, head, oid, state.index, names, name, url, push, remotes, merges]));
    return { name, upstream, counts, push, version, publish };
  }));
  return { targets, unpublished:branch && !remotes.length && !merges.length };
}

async function advertised(git, name, ref) {
  try {
    const raw = await git(['ls-remote', '--exit-code', '--heads', '--', name, ref]);
    const [oid, target] = raw.trimEnd().split('\t');
    requireTarget(target === ref && /^[a-f0-9]{40,64}$/.test(oid));
    return oid;
  } catch (error) {
    if (error.code === 2 && !error.killed) return null;
    throw error;
  }
}

async function ancestor(git, from, to) {
  try {
    await git(['merge-base', '--is-ancestor', from, to]);
    return true;
  } catch (error) {
    if (error.code === 1) return false;
    throw error;
  }
}

export async function runRemote(request, git, inspect) {
  const { action, remote:name, version } = request;
  async function verify() {
    const { tree, state } = await inspect();
    const { targets } = await remoteState(tree, state, git);
    const target = targets.find(t => t.name === name);
    requireTarget(target?.version && target.version === version);
    const current = await inspect();
    requireTarget(current.tree.key === tree.key && current.state.head === state.head && current.state.oid === state.oid &&
      current.state.index === state.index);
    if (action === 'pullBranch') requireTarget(!current.state.files.length, 'pullDirty');
    return { ...target, head:state.head, oid:state.oid };
  }
  const target = await verify();
  const fetch = ref => git(['fetch', '--no-prune', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head',
    '--refmap=', '--', name, '+refs/heads/' + ref + ':refs/remotes/' + name + '/' + ref]);
  if (action === 'fetchRemote') {
    await fetch('*');
    return;
  }
  if (action === 'publishBranch') {
    requireTarget(target.publish && target.head !== 'HEAD', 'publishTracked');
    const ref = 'refs/heads/' + target.head;
    const tracking = 'refs/remotes/' + name + '/' + target.head;
    await git(['check-ref-format', ref]);
    const mapping = await config(git, 'remote.' + name + '.fetch');
    requireTarget(mapping.some(spec => ['refs/heads/*:refs/remotes/' + name + '/*', ref + ':' + tracking].includes(spec.replace(/^\+/, ''))),
      'noMapping');
    requireTarget(await advertised(git, name, ref) === null, 'alreadyPublished');
    await verify();
    // 空期望值只允许创建引用，即使检查后远端刚出现同名分支也不能更新它。
    const result = await git(['-c', 'remote.' + name + '.mirror=false', 'push', '--porcelain', '--no-follow-tags',
      '--recurse-submodules=no', '--force-with-lease=' + ref + ':', '--', name, target.oid + ':' + ref]);
    requireTarget(result.split('\n').some(line => line.startsWith('*\t') && line.split('\t')[1]?.endsWith(':' + ref)),
      'publishUnknown');
    try {
      requireTarget(await advertised(git, name, ref) === target.oid);
      requireTarget((await git(['rev-parse', '--verify', tracking])).trim() === target.oid);
      await verify();
      await git(['branch', '--set-upstream-to=' + tracking, '--', target.head]);
    } catch {
      throw new TargetError('trackingFailed');
    }
    return;
  }
  requireTarget(target.upstream, 'noUpstream');
  const ref = 'refs/heads/' + target.upstream;
  await git(['check-ref-format', ref]);
  if (action === 'pullBranch') {
    const advertisedTip = await advertised(git, name, ref);
    requireTarget(advertisedTip, 'missingUpstream');
    await fetch(target.upstream);
    const tip = (await git(['rev-parse', '--verify', 'refs/remotes/' + name + '/' + target.upstream])).trim();
    requireTarget(advertisedTip === tip && await advertised(git, name, ref) === tip, 'pullChanged');
    if (tip === target.oid || await ancestor(git, tip, target.oid)) return;
    requireTarget(await ancestor(git, target.oid, tip), 'diverged');
    await verify();
    // 固定已核对的提交，禁止自动暂存、合并提交及覆盖忽略文件。
    await git(['-c', 'branch.' + target.head + '.mergeOptions=--ff-only', '-c', 'submodule.recurse=false',
      'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-edit', '--', tip]);
    return;
  }
  requireTarget(action === 'pushBranch' && target.push, 'pushTarget');
  requireTarget(await advertised(git, name, ref), 'missingUpstream');
  await verify();
  try {
    await git(['-c', 'remote.' + name + '.mirror=false', 'push', '--porcelain', '--no-follow-tags',
      '--recurse-submodules=no', '--', name, target.oid + ':' + ref]);
  } catch (error) {
    if (/^!\t/m.test(String(error.stdout))) throw new TargetError('pushRejected');
    throw error;
  }
}
