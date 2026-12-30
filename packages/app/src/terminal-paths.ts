import { createContext } from 'react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import type { Project, ReviewSettings } from '@twist/types';

export interface TerminalPath {
  path: string;
  point?: { lineNumber: number; column: number };
}
type Candidate = { project: Project; path: string };
type Target = Candidate & { directory: boolean };
export interface TerminalWorkspace {
  projects: Project[];
  review: ReviewSettings;
  foreground: boolean;
  open(target: Target, point?: TerminalPath['point']): void;
}
export const TerminalNavigation = createContext<TerminalWorkspace | null>(null);

function slash(path: string) {
  return path.replaceAll('\\', '/');
}

function candidates(value: string, cwd: string, { projects, review }: TerminalWorkspace) {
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
  if (/^(?:[a-z]:)?\//i.test(path)) {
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
    while (queue.length && !signal.aborted && !uncertain && matches.length < 2) {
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
  if (!signal.aborted && !uncertain && matches.length === 1 && !matches[0]!.project.gitBusy) return matches[0];
}

export async function openPath(file: TerminalPath, cwd: string, current: () => TerminalWorkspace, signal: AbortSignal) {
  const workspace = current();
  const target = await resolvePath(file, cwd, workspace, signal);
  if (!target) return;
  const { project, path, directory } = target;
  try {
    // The editor reuses its own tab and draft. Never seed it from terminal text.
    await workspaceRequest(routes.files, project.id, directory ? { action: 'list', path } :
      { action: 'read', path, version: '' }, signal);
    if (!signal.aborted) current().open(target, file.point);
  } catch { /* The entry may have changed or disappeared since the probe. */ }
}
