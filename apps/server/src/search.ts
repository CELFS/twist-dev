import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { join, matchesGlob } from 'node:path';
import { searchByteLimit } from '@twist/core';
import type { FileMatch, FileResults } from '@twist/types';
import { matcher, pathFilter, searchOptions } from './search-pattern.ts';
import { revision } from './files.ts';
import { noLinks, ProjectError } from './directories.ts';
import { safePath, sensitive, type Checkout } from './git/changes.mjs';

const excluded = /^(?:node_modules|vendor|bower_components|dist|build|coverage|out|target|\.git|\.svn|\.hg|\.next|\.nuxt|\.output|\.turbo|\.cache|\.vite|\.venv|venv|__pycache__|\.pnpm-store|\.yarn|Pods|DerivedData)$/i;
const maxBytes = 1024 * 1024;
const maxResults = 80;
interface Rule { root: string; glob: string; negative: boolean; directory: boolean; local: boolean }

// Prefix segments so wildcard rules also match dotfiles, including in nested ignore files.
function segments(value: string, pattern = false) {
  return value.split('/').map(part => pattern && part === '**' ? part : '_' + part).join('/');
}

function rulesFor(root: string, text: string): Rule[] {
  const rules: Rule[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const negative = line.startsWith('!');
    const value = line.slice(Number(negative)).replace(/(?<!\\) +$/, '');
    const directory = value.endsWith('/');
    const path = value.slice(0, directory ? -1 : undefined);
    if (!path) continue;
    if (path.length > 1024 || rules.length >= 2048) throw new ProjectError('searchFailed');
    const glob = path.replace(/^\//, '').replace(/\\([#! ])/g, '$1').replace(/[{}()]/g, '[$&]');
    rules.push({ root, glob: segments(glob, true), negative, directory, local: !path.includes('/') });
  }
  return rules;
}

function ignored(rules: Rule[], path: string, name: string, directory: boolean) {
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i]!;
    if (rule.directory && !directory) continue;
    const target = rule.local ? '_' + name : segments(path.slice(rule.root.length));
    if (target === rule.glob || (/[?*\[\\]/.test(rule.glob) && matchesGlob(target, rule.glob))) return !rule.negative;
  }
  return false;
}

export function fileScore(path: string, query: string) {
  const value = path.toLowerCase();
  const name = value.slice(value.lastIndexOf('/') + 1);
  if (name === query) return 500;
  if (name.startsWith(query)) return 400;
  if (name.includes(query)) return 300;
  if (value.includes(query)) return 200;
  let offset = 0;
  for (const part of query) {
    const index = value.indexOf(part, offset);
    if (index < 0) return 0;
    offset = index + part.length;
  }
  return 100 / (1 + offset);
}

// Bound reads even if a file grows after stat. Never follow a link or use a caller-supplied path.
async function readText(target: string, signal: AbortSignal, path?: string) {
  const file = await open(target, constants.O_RDONLY | noLinks | constants.O_NONBLOCK);
  try {
    const stat = await file.stat({ bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.size > maxBytes) throw new ProjectError('protectedFile');
    const data = Buffer.alloc(Number(stat.size));
    let offset = 0;
    while (offset < data.length) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new ProjectError('diskChanged');
      offset += bytesRead;
    }
    const end = await lstat(target, { bigint: true });
    if (end.dev !== stat.dev || end.ino !== stat.ino || end.ctimeNs !== stat.ctimeNs ||
      await realpath(target) !== target || data.includes(0)) throw new ProjectError('protectedFile');
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), version: path ? revision(target, end) : '' };
  } finally { await file.close(); }
}

export async function searchFiles(project: Pick<Checkout, 'path' | 'verify'>, mode: 'names' | 'contents', input: string,
  recent: string[], signal: AbortSignal, options = searchOptions()): Promise<FileResults> {
  const tabs = new Map(options.tabs.map(tab => [tab.path, tab.draft]));
  const foldersWithTabs = new Set<string>();
  for (const path of tabs.keys()) {
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) foldersWithTabs.add(path.slice(0, i + 1));
  }
  const filter = pathFilter(options);
  const scope = options.directory && options.directory + '/';
  const find = mode === 'contents' ? matcher(input, options) : undefined;
  const query = input.trim().toLowerCase();
  const matches: FileMatch[] = [];
  const candidates: FileMatch[] = [];
  let cursor = options.cursor;
  let next: FileResults['next'];
  let limited = false;
  let visited = 0;
  let remaining = searchByteLimit;
  const deadline = Date.now() + 6000;
  await project.verify();
  const folders: { prefix: string; rules: Rule[] }[] = [{ prefix: '', rules: [] }];
  async function inspect(path: string, score: number) {
    try {
      const target = join(project.path, path);
      const stat = await lstat(target);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes || await realpath(target) !== target) return;
      if (mode === 'names') {
        candidates.push({ path, score: query ? score : stat.mtimeMs });
        return;
      }
      if (stat.size > remaining) { limited = true; return; }
      remaining -= stat.size;
      const disk = await readText(target, signal, path);
      // Consume each batch in directory order, independent of read completion order.
      return () => {
        const draft = tabs.get(path);
        const version = draft?.version ?? disk.version;
        const resume = options.cursor?.path === path ? options.cursor : undefined;
        if (resume && resume.version !== version) throw new ProjectError('diskChanged');
        const skip = resume?.skip ?? 0;
        const { hits, limited: more } = find!(path, draft?.text ?? disk.text, version, !!draft, maxResults - matches.length, skip);
        matches.push(...hits);
        if (more) next = { path, skip: skip + hits.length, version };
      };
    } catch (error) {
      signal.throwIfAborted();
      if (options.cursor?.path === path) throw new ProjectError('diskChanged');
    }
  }
  for (const { prefix, rules } of folders) {
    signal.throwIfAborted();
    if (limited || next) break;
    const target = prefix ? join(project.path, prefix.slice(0, -1)) : project.path;
    try {
      if (await realpath(target) !== target) continue;
      if (prefix && await lstat(join(target, '.git')).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      })) continue;
      let inherited = rules;
      try {
        const ignore = join(target, '.gitignore');
        if (await realpath(ignore) !== ignore) throw new ProjectError('protectedFile');
        const { text: patterns } = await readText(ignore, signal);
        inherited = rules.concat(rulesFor(prefix, patterns));
        if (inherited.length > 2048) { limited = true; break; }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { signal.throwIfAborted(); limited = true; break; }
      }
      const batch: (() => ReturnType<typeof inspect>)[] = [];
      async function flush() {
        for (const consume of await Promise.all(batch.splice(0).map(read => read()))) {
          if (next) break;
          consume?.();
        }
      }
      const dir = await opendir(target);
      for await (const entry of dir) {
        signal.throwIfAborted();
        if (++visited > 25000 || Date.now() > deadline || limited) { limited = true; break; }
        const path = prefix + entry.name;
        if (excluded.test(entry.name) || !safePath(path) || sensitive(path) ||
          ignored(inherited, path, entry.name, entry.isDirectory())) continue;
        if (entry.isDirectory()) {
          const child = path + '/';
          if ((!scope || scope.startsWith(child) || child.startsWith(scope)) &&
            (!options.opened || foldersWithTabs.has(child))) {
            folders.push({ prefix: child, rules: inherited });
          }
        }
        if (!entry.isFile() || !path.startsWith(scope) || (options.opened && !tabs.has(path)) || !filter(path)) continue;
        const score = mode === 'names' && query ? fileScore(path, query) : 1;
        if (!score) continue;
        if (mode === 'contents' && cursor) {
          if (path !== cursor.path) continue;
          cursor = undefined;
        }
        batch.push(() => inspect(path, score));
        if (batch.length === 8) await flush();
        if (next) break;
      }
      await flush();
    } catch (error) {
      signal.throwIfAborted();
      if (!prefix || (error instanceof ProjectError && ['searchPreviewLimit', 'diskChanged'].includes(error.message))) throw error;
    }
  }
  const order = (a: FileMatch, b: FileMatch) => b.score - a.score || a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0);
  if (mode === 'names') {
    candidates.sort(order);
    const wanted = query ? candidates : [...candidates.filter(item => recent.includes(item.path)), ...candidates];
    const seen = new Set<string>();
    for (const candidate of wanted) {
      signal.throwIfAborted();
      if (cursor) {
        if (candidate.path !== cursor.path) continue;
        cursor = undefined;
      }
      if (seen.has(candidate.path)) continue;
      if (matches.length >= (query ? maxResults : 8 + recent.length)) {
        if (query) next = { path: candidate.path, skip: 0 };
        break;
      }
      if (seen.size >= 400 || Date.now() > deadline + 1000) { limited = true; break; }
      seen.add(candidate.path);
      try {
        await readText(join(project.path, candidate.path), signal);
        matches.push(candidate);
      } catch { signal.throwIfAborted(); }
    }
  }
  signal.throwIfAborted();
  await project.verify();
  if (cursor && !limited) throw new ProjectError('diskChanged');
  return { matches: matches.sort(order), limited, next };
}
