import { createContext } from 'react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import type { Project, ReviewSettings } from '@twist/types';

export interface TerminalPath {
  path: string;
  point?: { lineNumber: number; column: number };
}
type Candidate = { project: Project; path: string };
export type Target = Candidate & { directory: boolean };
export interface TerminalWorkspace {
  projects: Project[];
  review: ReviewSettings;
  platform: string;
  foreground: boolean;
  open(target: Target, point?: TerminalPath['point']): void;
}
export const TerminalNavigation = createContext<TerminalWorkspace | null>(null);

function slash(path: string) {
  return path.replaceAll('\\', '/');
}

function candidates(value: string, cwd: string, { projects, review }: TerminalWorkspace, suffix = false) {
  const path = slash(value).replace(/\/$/, '');
  const roots = new Map(projects.map(project => [slash(project.path).replace(/\/$/, ''), project]));
  const found = new Map<string, Candidate>();
  function absolute(full: string) {
    let root = full;
    while (root) {
      const project = roots.get(root);
      if (project) {
        found.set(full, { project, path: full.slice(root.length + 1) });
        return;
      }
      const separator = root.lastIndexOf('/');
      if (separator < 0) return;
      root = root.slice(0, separator);
    }
  }
  if (suffix) {
    const [prefix, ...rest] = path.split('/');
    if (!prefix || prefix.includes(':') || prefix.startsWith('.') || !rest.length ||
      rest.some(part => !part || part.startsWith('.'))) return [];
    for (const root of roots.keys()) absolute([root, ...rest].join('/'));
  } else if (/^(?:[a-z]:)?\//i.test(path)) {
    absolute(path);
  } else {
    const [first, ...rest] = path.split('/');
    const relative = first === '.' || first === '..';
    const aliases = review.config.sites.filter(site => site.name === first || site.dir === first || site.id === first)
      .map(site => review.bindings[site.id]);
    const named = relative ? [] : [...roots].filter(([root, project]) => first === root.split('/').at(-1) ||
      first === project.name || aliases.includes(project.id));
    if (named.length) {
      for (const [root] of named) absolute([root, ...rest].join('/'));
    } else {
      if (!relative) for (const root of roots.keys()) absolute(root + '/' + path);
      if (cwd) {
        const parts = slash(cwd).replace(/\/$/, '').split('/');
        for (const part of path.split('/')) {
          if (part === '.') continue;
          if (part === '..') {
            if (parts.length <= 1) return [];
            parts.pop();
          } else parts.push(part);
        }
        absolute(parts.join('/'));
      }
    }
  }
  return [...found.values()].filter(({ project }) => project.state !== 'missing');
}

// Probe exact names only for the hovered or clicked token. Never enumerate project trees.
export async function resolvePath(file: TerminalPath, cwd: string, workspace: TerminalWorkspace, signal: AbortSignal) {
  const queue = candidates(file.path, cwd, workspace);
  const matches: Target[] = [];
  let uncertain = false;
  async function check() {
    while (queue.length && !signal.aborted && !uncertain) {
      const item = queue.shift()!;
      try {
        const { directory } = await workspaceRequest<{ directory: boolean | null }>(routes.files, item.project.id,
          { action: 'locate', path: item.path }, signal);
        if (directory === null) continue;
        if (directory ? !file.point : !/[\\/]$/.test(file.path)) matches.push({ ...item, directory });
      } catch { uncertain = true; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, check));
  if (uncertain || signal.aborted) return;
  if (matches.length === 1) return matches[0]!.project.gitBusy ? undefined : matches[0];
  if (!matches.length) {
    // A report may abbreviate its project prefix. Strip only that one segment.
    queue.push(...candidates(file.path, cwd, workspace, true));
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, check));
  }
  if (!uncertain && !signal.aborted && matches.some(item => !item.project.gitBusy)) return matches;
}

export type ChoosePath = (targets: Target[], file: TerminalPath, signal: AbortSignal) => Promise<Target | undefined>;

export async function openPath(file: TerminalPath, cwd: string, current: () => TerminalWorkspace,
  signal: AbortSignal, choose: ChoosePath) {
  const result = await resolvePath(file, cwd, current(), signal);
  const target = Array.isArray(result) ? await choose(result, file, signal) : result;
  if (!target || signal.aborted || !current().projects.some(item => item.id === target.project.id &&
    item.path === target.project.path && item.state !== 'missing' && !item.gitBusy)) return;
  const { project, path, directory } = target;
  try {
    // The editor reuses its own tab and draft. Never seed it from terminal text.
    await workspaceRequest(routes.files, project.id, directory ? { action: 'list', path } :
      { action: 'read', path, version: '' }, signal);
    if (!signal.aborted) current().open(target, file.point);
  } catch { /* The entry may have changed or disappeared since the probe. */ }
}
