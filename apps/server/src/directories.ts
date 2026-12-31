import { captureGit } from './git/diagnostic.ts';
import { execFile } from 'node:child_process';
import { hash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep, normalize } from 'node:path';
import { promisify } from 'node:util';
import { parse, type ParseError } from 'jsonc-parser';
import { siteRoot } from '@twist/core';
import type { Candidate, Manager, Selection } from '@twist/types';
import { pickWindows, windows } from './platform.ts';
import { root } from './control.ts';

export const run = promisify(execFile);
export const digest = (value: unknown) => hash('sha256', JSON.stringify(value));
export const noLinks = process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;
export class ProjectError extends Error {}

export async function identity(path: string) {
  const stat = await lstat(path, { bigint: true });
  if (!stat.isDirectory() || await realpath(path) !== path) throw new ProjectError('unavailable');
  return [stat.dev, stat.ino, stat.birthtimeNs].join(':');
}

export async function plainFile(path: string, limit = Infinity) {
  if (windows && await realpath(path) !== path) throw new ProjectError('unavailable');
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | noLinks);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new ProjectError('unavailable');
    return await file.readFile('utf8');
  } finally {
    await file.close();
  }
}

export async function choose(source: 'folder' | 'workspace', multiple = false): Promise<Candidate[]> {
  if (windows) {
    const selected = await pickWindows(source === 'folder').catch(() => { throw new ProjectError('pickerFailed'); });
    return selected ? candidates(selected, source) : [];
  }
  if (process.platform !== 'darwin') throw new ProjectError('pickerFailed');
  const picker = source === 'folder' ? 'choose folder' : 'choose file of type {"code-workspace"}';
  const many = source === 'folder' && multiple;
  const selection = many ? [
    'set picked to choose folder with multiple selections allowed',
    'set output to ""',
    'repeat with itemPath in picked',
    'set dirPath to POSIX path of (contents of itemPath)',
    'if (dirPath contains linefeed) or (dirPath contains return) then error number -50',
    'set output to output & dirPath & linefeed',
    'end repeat',
    'return output',
  ].join('\n') : 'return POSIX path of (' + picker + ')';
  const script = 'try\n' + selection + '\non error number -128\nreturn ""\nend try';
  const { stdout } = await run('/usr/bin/osascript', ['-e', script], { timeout: 120000 })
    .catch(() => { throw new ProjectError('pickerFailed'); });
  const picked = stdout.replace(/\n$/, '');
  const paths = many ? picked.split('\n').filter(Boolean) : picked ? [picked] : [];
  if (paths.length > 500) throw new ProjectError('invalidDrop');
  return (await Promise.all(paths.map(path => candidates(path, source)))).flat();
}

async function candidates(path: string, source: 'folder' | 'workspace'): Promise<Candidate[]> {
  if (source === 'folder') {
    const dir = resolve(path);
    return [{ path: dir, name: basename(dir) || dir, duplicate: false }];
  }
  const errors: ParseError[] = [];
  const raw = await plainFile(path, 1048576).catch(() => { throw new ProjectError('badWorkspace'); });
  const data = parse(raw, errors, { allowTrailingComma: true });
  if (errors.length || !Array.isArray(data?.folders) || data.folders.length > 500) throw new ProjectError('badWorkspace');
  const result: Candidate[] = [];
  for (const folder of data.folders) {
    const dir = folder?.path;
    if (typeof dir !== 'string' || !dir.trim() ||
        (/^[a-z][\w+.-]*:/i.test(dir) && !(windows && /^[a-z]:[\\/]/i.test(dir))) ||
        /^(?:\/\/|~)|[\x00-\x1f]|\$\{/.test(dir) || (windows && dir.startsWith('\\\\'))) {
      result.push({ path: '', name: '', duplicate: false, invalid: true });
      continue;
    }
    const target = resolve(dirname(path), dir);
    const name = typeof folder.name === 'string' && folder.name.trim() || basename(target) || target;
    result.push({ path: target, name, duplicate: false });
  }
  if (!result.length) throw new ProjectError('badWorkspace');
  return result;
}

async function selectedTree(path: string) {
  const trees = await registered(path, undefined, true).catch(() => []);
  return trees.find(tree => tree.path === path);
}

export function importer(pick = choose) {
  const pending = new Map<string, { folders: Candidate[]; expires: number }>();
  const identities = new WeakMap<Candidate, { key: string; tree?: string }>();
  async function offer(folders: Candidate[], known: Set<string>): Promise<Selection> {
    const seen = new Set<string>();
    for (const folder of folders) {
      if (folder.invalid || /[\x00-\x1f\x7f]/.test(folder.path) || folder.path.split(sep).some(part => /^\.git$/i.test(part))) {
        folder.invalid = true;
        continue;
      }
      const canonical = await realpath(folder.path).catch(() => null);
      const key = canonical && await identity(canonical).catch(() => null);
      if (!canonical || !key) {
        folder.invalid = true;
        continue;
      }
      folder.duplicate = known.has(canonical) || known.has(key) || seen.has(key);
      if (canonical !== folder.path) {
        if (!folder.duplicate) folder.invalid = true;
        continue;
      }
      seen.add(key);
      identities.set(folder, { key });
      folder.canReveal = true;
    }
    const valid = folders.filter(f => !f.invalid && !f.duplicate);
    for (let i = 0; i < valid.length; i += 4) {
      await Promise.all(valid.slice(i, i + 4).map(async folder => {
        const tree = await selectedTree(folder.path);
        if (tree) {
          identities.get(folder)!.tree = tree.key;
          folder.git = tree.git;
          folder.branch = tree.branch || tree.commit;
        }
      }));
    }
    const token = randomBytes(24).toString('hex');
    for (const [key, entry] of pending) if (entry.expires <= Date.now()) pending.delete(key);
    if (folders.some(folder => identities.has(folder))) {
      if (pending.size >= 32) pending.delete(pending.keys().next().value!);
      pending.set(token, { folders, expires: Date.now() + 600000 });
    }
    return { token, folders };
  }
  return {
    async select(source: 'folder' | 'workspace', known: Set<string>) {
      return offer(await pick(source, true), known);
    },
    async selectDropped(paths: unknown, known: Set<string>) {
      if (!Array.isArray(paths) || !paths.length || paths.length > 32) throw new ProjectError('invalidDrop');
      const folders: Candidate[] = [];
      let workspace = false;
      for (const path of paths) {
        if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path ||
            /[\x00-\x1f\x7f]/.test(path)) throw new ProjectError('invalidDrop');
        const stat = await lstat(path).catch(() => null);
        const file = stat?.isFile() && /\.code-workspace$/i.test(path);
        if (file) workspace = true;
        if (!stat || (!file && !stat.isDirectory() && !stat.isSymbolicLink()) ||
            (file && await realpath(path) !== path)) {
          folders.push({ path, name: basename(path), duplicate: false, invalid: true });
        } else {
          try {
            folders.push(...await candidates(path, file ? 'workspace' : 'folder'));
          } catch (error) {
            if (!(error instanceof ProjectError) || error.message !== 'badWorkspace') throw error;
            folders.push({ path, name: basename(path), duplicate: false, invalid: true, badWorkspace: true });
          }
        }
        if (folders.length > 500) throw new ProjectError('invalidDrop');
      }
      return { ...await offer(folders, known), workspace };
    },
    async verify(folder: Candidate, key: string) {
      const expected = identities.get(folder);
      if (!expected) return;
      const repo = await selectedTree(folder.path);
      if (expected.key !== key || expected.tree !== repo?.key || folder.git?.root !== repo?.root) throw new ProjectError('outdated');
    },
    async directory(token: string, index: number) {
      // Opening a folder must leave the selection available for import.
      const selection = pending.get(token);
      const folder = selection?.folders[index];
      if (!selection || selection.expires <= Date.now() || !folder || folder.invalid ||
          identities.get(folder)?.key !== await identity(folder.path)) throw new ProjectError('outdated');
      return folder.path;
    },
    take(token: string, indexes: number[]) {
      const selection = pending.get(token);
      pending.delete(token);
      if (!selection || selection.expires <= Date.now()) throw new ProjectError('outdated');
      return indexes.map(index => {
        const folder = selection.folders[index];
        if (!folder || folder.invalid || folder.duplicate || !identities.has(folder)) throw new ProjectError('duplicate');
        return folder;
      });
    },
  };
}

export async function git(cwd: string, ...args: string[]) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  env.GIT_NO_LAZY_FETCH = '1';
  const command = run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    { cwd, env, timeout: 4000, encoding: 'buffer' });
  const { stdout } = await command.catch(captureGit(command.child, args));
  return new TextDecoder('utf-8', { fatal: true }).decode(stdout);
}

export async function repository(path: string, expected?: string) {
  const repo = await locateRepository(path);
  if (repo.root !== path || (expected && expected !== repo.common)) throw new ProjectError('unavailable');
  return repo;
}

function gitPath(path: string) {
  return windows && path ? normalize(path) : path;
}

export async function locateRepository(path: string) {
  const [top, gitDir, common, tail, ...rest] = (await git(path, 'rev-parse', '--show-toplevel', '--absolute-git-dir',
    '--path-format=absolute', '--git-common-dir')).split('\n').map(gitPath);
  if (!top || !gitDir || !common || tail !== '' || rest.length || /[\x00-\x1f\x7f]/.test(top + gitDir + common) ||
      (top !== path && !path.startsWith(top + sep)) || await realpath(top) !== top ||
      await realpath(gitDir) !== gitDir || await realpath(common) !== common) throw new ProjectError('unavailable');
  const dot = join(top, '.git');
  const marker = await lstat(dot);
  if (!marker.isDirectory() && !marker.isFile()) throw new ProjectError('unavailable');
  if (marker.isDirectory()) {
    if (dot !== gitDir || common !== gitDir) throw new ProjectError('unavailable');
  } else if (dirname(gitDir) !== join(common, 'worktrees') ||
    resolve(gitDir, (await plainFile(join(gitDir, 'gitdir'))).trimEnd()) !== dot) throw new ProjectError('unavailable');
  return { root: top, common, gitDir, key: await identity(gitDir) };
}

export async function registered(path: string, unverified = new Set<string>(), ownOnly = false) {
  const repo = await locateRepository(path);
  const scoped = repo.root !== path;
  const raw = await git(path, 'worktree', 'list', '--porcelain', '-z');
  const trees = [];
  for (const record of raw.split('\0\0')) {
    const [line, ...fields] = record.split('\0');
    if (!line?.startsWith('worktree ') || fields.some(f => /^(bare|prunable)( |$)/.test(f))) continue;
    const dir = gitPath(line.slice(9));
    if ((scoped || ownOnly) && dir !== repo.root) continue;
    if (dir !== repo.root && (dirname(dir) !== dirname(path) || /[\x00-\x1f]/.test(dir))) continue;
    const info = dir === repo.root ? repo : await repository(dir, repo.common).catch(() => null);
    if (!info) {
      unverified.add(dir);
      continue;
    }
    const branch = fields.find(f => f.startsWith('branch refs/heads/'))?.slice(18) ?? '';
    const commit = fields.find(f => f.startsWith('HEAD '))?.slice(5, 12) ?? '';
    const git = { root: dir, scoped, linked: info.gitDir !== info.common };
    trees.push({ path: scoped ? path : dir, ...info, git, branch, commit: commit === '0000000' ? '' : commit });
  }
  return trees;
}

export async function environments(path: string) {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter(entry => entry.isFile() && /^\.env(?:[.-][\w.-]+)?$/i.test(entry.name))
      .map(entry => entry.name).sort();
  } catch { return null; }
}

export function accessDenied(error: NodeJS.ErrnoException) {
  return error.code === 'EACCES' || error.code === 'EPERM';
}

export async function manifest(path: string) {
  let denied = false;
  let packageState: 'packageFound' | 'fileAbsent' | 'badPackage' | 'scanFailed' = 'packageFound';
  let raw: string | undefined;
  try {
    raw = await plainFile(join(path, 'package.json'));
  } catch (error) {
    const cause = error as NodeJS.ErrnoException;
    denied = accessDenied(cause);
    packageState = cause.code === 'ENOENT' ? 'fileAbsent' : 'scanFailed';
  }
  let data;
  if (raw !== undefined) {
    try {
      data = JSON.parse(raw);
      if (!data || typeof data !== 'object' || Array.isArray(data)) packageState = 'badPackage';
    } catch { packageState = 'badPackage'; }
  }
  const scripts = data?.scripts ?? {};
  const names = Object.keys(scripts).filter(s => /^[\w][\w.:-]*$/.test(s) && typeof scripts[s] === 'string' && scripts[s].trim());
  const manager: Manager = /^yarn@/.test(data?.packageManager) ? 'yarn' :
    /^pnpm@/.test(data?.packageManager) || await exists(path, 'pnpm-lock.yaml') ? 'pnpm' : 'npm';
  const automatic = scripts.dev === 'next dev' && path !== root;
  const needsInstall = automatic && !await exists(path, 'node_modules/next/dist/bin/next');
  const version = /^pnpm@(\d+\.\d+\.\d+)(?:\+.*)?$/.exec(data?.packageManager)?.[1];
  const installVersion = version && needsInstall && await exists(path, 'pnpm-lock.yaml') &&
    !(await Promise.all(['package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb'].map(name => exists(path, name)))).some(Boolean)
    ? version : '';
  const homepage = packageState === 'packageFound' ? siteRoot(data.homepage, true) : undefined;
  const packageVersion = packageState === 'packageFound' && typeof data.version === 'string' ? data.version : undefined;
  return { packageState, packageVersion, denied, homepage, automatic, manager, names: path === root ? [] : names, signature: digest(scripts), needsInstall, installVersion };
}

export function exists(path: string, name: string) {
  return lstat(join(path, name)).then(() => true, () => false);
}
