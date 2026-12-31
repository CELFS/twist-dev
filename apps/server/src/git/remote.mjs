import { hash } from 'node:crypto';

export const remoteActions = new Set(['fetchRemote', 'pullBranch', 'pullRebase', 'pushBranch']);
remoteActions.add('publishBranch');

export class TargetError extends Error {}
function requireTarget(condition, message = 'remoteChanged') {
  if (!condition) throw new TargetError(message);
}

export async function config(git, key) {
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

const fetched = new Map();

function remoteKey(tree, name, url) {
  return hash('sha256', JSON.stringify([tree.common, name, url]));
}

async function localTip(git, name, branch) {
  if (!branch) return;
  const ref = 'refs/remotes/' + name + '/' + branch;
  const raw = await git(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', ref]);
  const record = raw.split('\n').find(line => line.startsWith(ref + '\0'));
  if (!record) return;
  const [, oid, link] = record.split('\0');
  if (!link && /^[a-f0-9]{40,64}$/.test(oid)) return oid;
}

// 只把名称和校验值交给页面，不返回仓库地址或 Git 输出。
export async function remoteState(tree, state, git, internal = false) {
  const { head, oid } = state;
  const names = (await git(['remote'])).trimEnd().split('\n').filter(Boolean);
  if (!names.length) return { targets:[], unpublished:false };
  const raw = await git(['config', '--null', '--get-regexp', '^(branch\\..*\\.(remote|merge|pushremote)|remote\\..*|push\\.default)$']);
  const settings = new Map();
  for (const field of raw.split('\0').filter(Boolean)) {
    const [key, ...value] = field.split('\n');
    if (!settings.has(key)) settings.set(key, []);
    settings.get(key).push(value.join('\n'));
  }
  const get = key => settings.get(key) ?? [];
  const branchConfig = key => get('branch.' + head + '.' + key);
  const remotes = branchConfig('remote'), merges = branchConfig('merge');
  const branch = head !== '(detached)' && oid !== '(initial)';
  const tracked = branch && remotes.length === 1 && merges.length === 1 && merges[0].startsWith('refs/heads/');
  const unpublished = branch && remotes.length <= 1 && !merges.length;
  const configured = [branchConfig('pushremote'), get('remote.pushdefault'), remotes].find(values => values.length);
  const preferred = configured ? configured.length === 1 && configured[0] : names.length === 1 ? names[0] : 'origin';
  const mode = (get('push.default').at(-1) ?? 'simple').toLowerCase();
  const targets = await Promise.all(names.map(async name => {
    const address = await endpoint(git, name);
    const option = key => get('remote.' + name + '.' + key);
    if (!address || option('vcs').length || option('uploadpack').length) return { name };
    const { url } = address;
    const key = remoteKey(tree, name, url);
    const upstream = tracked && name === remotes[0] ? merges[0].slice(11) : '';
    const mapped = ref => option('fetch').length === 1 && ['refs/heads/*:refs/remotes/' + name + '/*',
      'refs/heads/' + ref + ':refs/remotes/' + name + '/' + ref].includes(option('fetch')[0].replace(/^\+/, ''));
    const tip = await localTip(git, name, upstream);
    const freshness = fetched.get(key);
    const missing = freshness?.missing;
    const counts = tip && !missing?.has(upstream) && mapped(upstream) && state.upstream === name + '/' + upstream ? state.counts : undefined;
    const writable = address.push && !option('push').length && !option('receivepack').length &&
      !option('mirror').length && (!configured || preferred === name);
    const publish = unpublished && writable && mapped(head);
    let pushBranch;
    if (tracked && writable && preferred === name && names.includes(remotes[0]) && state.counts) {
      if (mode === 'current' || mode === 'simple' && (!upstream || upstream === head)) pushBranch = head;
      if (upstream && ['upstream', 'tracking'].includes(mode)) pushBranch = upstream;
    }
    if (pushBranch && !mapped(pushBranch)) pushBranch = undefined;
    const pushTip = pushBranch === upstream ? tip : await localTip(git, name, pushBranch);
    let pushCounts;
    if (pushTip && pushTip === tip && counts) pushCounts = counts;
    else if (pushTip && !missing?.has(pushBranch)) {
      const result = await git(['rev-list', '--left-right', '--count', oid + '...' + pushTip, '--']);
      const [ahead, behind] = result.trim().split(/\s+/).map(Number);
      if (Number.isSafeInteger(ahead) && Number.isSafeInteger(behind)) pushCounts = { ahead, behind };
    }
    const binding = hash('sha256', JSON.stringify([tree.key, head, oid, state.index, names, name, url, address.push, raw]));
    const version = hash('sha256', JSON.stringify([binding, tip, pushTip]));
    return { name, upstream, counts, pushBranch, pushCounts, version, publish, preferred:name === preferred,
      missing:!!(missing?.has(upstream) || missing?.has(pushBranch)),
      fetchedAt:freshness?.time, ...(internal && { tip, pushTip, binding, key }) };
  }));
  return { targets, unpublished };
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

export async function runRemote(request, git, inspect, checkAdditions, publication) {
  const { action, remote:name, version } = request;
  const rebase = action === 'pullRebase';
  const pull = action === 'pullBranch' || rebase;
  async function verify(binding) {
    const { tree, state } = await inspect();
    const { targets } = await remoteState(tree, state, git, true);
    const target = targets.find(t => t.name === name);
    requireTarget(target?.version && (binding ? target.binding === binding : target.version === version));
    const current = await inspect();
    requireTarget(current.tree.key === tree.key && current.state.head === state.head && current.state.oid === state.oid &&
      current.state.index === state.index);
    return { ...target, head:state.head, oid:state.oid };
  }
  const target = await verify();
  const fetch = ref => git(['fetch', '--no-prune', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head',
    '--refmap=', '--', name, '+refs/heads/' + ref + ':refs/remotes/' + name + '/' + ref]);
  if (action === 'fetchRemote') {
    await fetch('*');
    await verify(target.binding);
    const missing = new Set();
    for (const branch of new Set([target.upstream, target.pushBranch].filter(Boolean))) {
      const tip = await localTip(git, name, branch);
      if (!tip) continue;
      const live = await advertised(git, name, 'refs/heads/' + branch);
      if (!live) missing.add(branch);
      else requireTarget(live === tip, 'remoteMoved');
    }
    fetched.set(target.key, { time:Date.now(), missing });
    if (fetched.size > 512) fetched.delete(fetched.keys().next().value);
    requireTarget(!missing.size, 'missingUpstream');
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
    const network = publication?.network ?? git;
    requireTarget(await advertised(network, name, ref) === null, 'alreadyPublished');
    await publication?.verify();
    await verify();
    // 空期望值只允许创建引用，即使检查后远端刚出现同名分支也不能更新它。
    const result = await network(['-c', 'remote.' + name + '.mirror=false', 'push', '--porcelain', '--no-follow-tags',
      '--recurse-submodules=no', '--force-with-lease=' + ref + ':', '--', name, target.oid + ':' + ref]);
    requireTarget(result.split('\n').some(line => line.startsWith('*\t') && line.split('\t')[1]?.endsWith(':' + ref)),
      'publishUnknown');
    try {
      requireTarget(await advertised(network, name, ref) === target.oid);
      requireTarget((await git(['rev-parse', '--verify', tracking])).trim() === target.oid);
      await publication?.verify();
      await verify(target.binding);
      await git(['branch', '--set-upstream-to=' + tracking, '--', target.head]);
    } catch (error) {
      throw new TargetError('trackingFailed', { cause:error });
    }
    return;
  }
  if (pull) requireTarget(target.upstream && target.counts, 'noUpstream');
  else requireTarget(action === 'pushBranch' && target.pushBranch && target.pushCounts, 'pushTarget');
  const ref = 'refs/heads/' + (pull ? target.upstream : target.pushBranch);
  await git(['check-ref-format', ref]);
  if (pull) {
    if (rebase) requireTarget(target.counts.ahead && target.counts.behind && !target.missing, 'pullChanged');
    const advertisedTip = await advertised(git, name, ref);
    requireTarget(advertisedTip, 'missingUpstream');
    if (rebase) requireTarget(advertisedTip === target.tip, 'remoteMoved');
    await fetch(target.upstream);
    const tip = (await git(['rev-parse', '--verify', 'refs/remotes/' + name + '/' + target.upstream])).trim();
    requireTarget(advertisedTip === tip && await advertised(git, name, ref) === tip, 'pullChanged');
    if (rebase) {
      // Check for a shared history and obstructing files before Git resets to the verified tip.
      await git(['merge-base', target.oid, tip]);
      await git(['read-tree', '--dry-run', '-m', '-u', target.oid, tip]);
      // read-tree can allow ignored files to be replaced, including a parent of an added file.
      const added = await git(['diff-tree', '-r', '-z', '--no-renames', '--diff-filter=A', '--name-only', target.oid, tip, '--']);
      if (added) await checkAdditions(added.split('\0').filter(Boolean));
      await verify();
      await git(['-c', 'submodule.recurse=false', '-c', 'rebase.updateRefs=false',
        'rebase', '--no-autostash', '--no-fork-point', tip]);
      const result = await inspect();
      requireTarget(result.state.head === target.head && await ancestor(git, tip, result.state.oid), 'pullChanged');
      return;
    }
    if (tip === target.oid || await ancestor(git, tip, target.oid)) return;
    requireTarget(await ancestor(git, target.oid, tip), 'diverged');
    const current = await verify(target.binding);
    requireTarget(current.tip === tip, 'pullChanged');
    if (target.pushBranch !== target.upstream) requireTarget(current.pushTip === target.pushTip);
    // 固定已核对的提交，禁止自动暂存、合并提交及覆盖忽略文件。
    await git(['-c', 'branch.' + target.head + '.mergeOptions=--ff-only', '-c', 'submodule.recurse=false',
      'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-edit', '--', tip]);
    const result = await inspect();
    requireTarget(result.state.oid === tip && result.state.head === target.head, 'pullChanged');
    return;
  }
  const live = await advertised(git, name, ref);
  requireTarget(live, 'missingUpstream');
  requireTarget(live === target.pushTip, 'remoteMoved');
  requireTarget(target.pushCounts.ahead && !target.pushCounts.behind && await ancestor(git, live, target.oid), 'diverged');
  await verify();
  try {
    await git(['-c', 'remote.' + name + '.mirror=false', 'push', '--porcelain', '--no-follow-tags',
      '--recurse-submodules=no', '--', name, target.oid + ':' + ref]);
    requireTarget(await advertised(git, name, ref) === target.oid, 'pushUnverified');
  } catch (error) {
    if (/^!\t/m.test(String(error.stdout))) throw new TargetError('pushRejected', { cause:error });
    throw error;
  }
}
