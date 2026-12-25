import { execFile } from 'node:child_process';
import { hash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parse, type ParseError } from 'jsonc-parser';
import type { Candidate, Manager, Selection } from '@twist/types';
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

export async function plainFile(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | noLinks);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1) throw new ProjectError('unavailable');
    return await file.readFile('utf8');
  } finally {
    await file.close();
  }
}

export async function choose(source: 'folder' | 'workspace'): Promise<Candidate[]> {
  if (process.platform !== 'darwin') throw new ProjectError('pickerFailed');
  const picker = source === 'folder' ? 'choose folder' : 'choose file of type {"code-workspace"}';
  const script = 'try\nreturn POSIX path of (' + picker + ')\non error number -128\nreturn ""\nend try';
  const { stdout } = await run('/usr/bin/osascript', ['-e', script], { timeout: 120000 });
  const path = stdout.replace(/\n$/, '');
  if (!path) return [];
  if (source === 'folder') {
    const dir = resolve(path);
    return [{ path: dir, name: basename(dir) || dir, duplicate: false }];
  }
  const errors: ParseError[] = [];
  const data = parse(await plainFile(path), errors, { allowTrailingComma: true });
  if (errors.length || !Array.isArray(data?.folders)) throw new ProjectError('badWorkspace');
  const result: Candidate[] = [];
  for (const folder of data.folders) {
    const dir = folder?.path;
    if (typeof dir !== 'string' || !dir.trim() || /^[a-z][\w+.-]*:|^\/\/|^~|[\x00-\x1f]|\$\{/i.test(dir)) continue;
    const target = resolve(dirname(path), dir);
    const name = typeof folder.name === 'string' && folder.name.trim() || basename(target) || target;
    result.push({ path: target, name, duplicate: false });
  }
  if (!result.length) throw new ProjectError('badWorkspace');
  return result;
}

export function importer(pick = choose) {
  const pending = new Map<string, { folders: Candidate[]; expires: number }>();
  return {
    async select(source: 'folder' | 'workspace', known: Set<string>): Promise<Selection> {
      const folders = await pick(source);
      for (const folder of folders) {
        folder.duplicate = known.has(folder.path);
        known.add(folder.path);
      }
      const token = randomBytes(24).toString('hex');
      for (const [key, entry] of pending) if (entry.expires <= Date.now()) pending.delete(key);
      if (folders.length) pending.set(token, { folders, expires: Date.now() + 600000 });
      return { token, folders };
    },
    take(token: string, indexes: number[]) {
      const selection = pending.get(token);
      pending.delete(token);
      if (!selection || selection.expires <= Date.now()) throw new ProjectError('outdated');
      return indexes.map(index => {
        const folder = selection.folders[index];
        if (!folder || folder.duplicate) throw new ProjectError('duplicate');
        return folder;
      });
    },
  };
}

export async function git(cwd: string, ...args: string[]) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  env.GIT_NO_LAZY_FETCH = '1';
  const { stdout } = await run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    { cwd, env, timeout: 4000, encoding: 'buffer' });
  return new TextDecoder('utf-8', { fatal: true }).decode(stdout);
}

export async function repository(path: string, expected?: string) {
  const dot = join(path, '.git');
  const marker = await lstat(dot);
  if (!marker.isDirectory() && !marker.isFile()) throw new ProjectError('unavailable');
  const [top, gitDir, common] = (await git(path, 'rev-parse', '--show-toplevel', '--absolute-git-dir',
    '--path-format=absolute', '--git-common-dir')).split('\n');
  if (!gitDir || !common || top !== path || (expected && expected !== common) ||
      await realpath(gitDir) !== gitDir || await realpath(common) !== common) throw new ProjectError('unavailable');
  if (marker.isDirectory()) {
    if (dot !== gitDir || common !== gitDir) throw new ProjectError('unavailable');
  } else if (dirname(gitDir) !== join(common, 'worktrees') ||
    (await plainFile(join(gitDir, 'gitdir'))).trimEnd() !== dot) throw new ProjectError('unavailable');
  return { common, gitDir, key: await identity(gitDir) };
}

export async function registered(path: string, unverified = new Set<string>()) {
  const repo = await repository(path);
  const raw = await git(path, 'worktree', 'list', '--porcelain', '-z');
  const trees = [];
  for (const record of raw.split('\0\0')) {
    const [line, ...fields] = record.split('\0');
    if (!line?.startsWith('worktree ') || fields.some(f => /^(bare|prunable)( |$)/.test(f))) continue;
    const dir = line.slice(9);
    if (dir !== path && (dirname(dir) !== dirname(path) || /[\x00-\x1f]/.test(dir))) continue;
    const info = dir === path ? repo : await repository(dir, repo.common).catch(() => null);
    if (!info) {
      unverified.add(dir);
      continue;
    }
    const branch = fields.find(f => f.startsWith('branch refs/heads/'))?.slice(18) ?? '';
    const commit = fields.find(f => f.startsWith('HEAD '))?.slice(5, 12) ?? '';
    trees.push({ path: dir, ...info, branch, commit: commit === '0000000' ? '' : commit });
  }
  return trees;
}

export async function manifest(path: string) {
  const raw = await plainFile(join(path, 'package.json')).catch(() => '');
  let data;
  try { data = JSON.parse(raw); } catch { data = {}; }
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
  return { automatic, manager, names: path === root ? [] : names, signature: digest(scripts), needsInstall, installVersion };
}

export function exists(path: string, name: string) {
  return lstat(join(path, name)).then(() => true, () => false);
}
