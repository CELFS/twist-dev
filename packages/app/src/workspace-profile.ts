import { defaultLayout } from '@twist/core';
import type { Layout, Project, ProjectGroup, TerminalSession } from '@twist/types';
import type { FileTab } from './file-tabs';

interface Folder { name: string; parent: number | null }
interface Shell { project: number; name: string; relative: string }
interface Tab { project: number; path: string; pinned: boolean; closed: boolean }
export interface Profile {
  format: 1; name: string; folders: Folder[]; groups: ProjectGroup[]; tabs: Tab[]; shells: Shell[];
  layout: Layout; selected?: number; file?: string;
}
export interface BoundProfile { profile: Profile; roots: string[] }

function check(value: unknown): asserts value {
  if (!value) throw new Error('workspaceInvalid');
}
function clean(text: string, limit = 100) {
  check(typeof text === 'string' && text.length <= limit && !/[\x00-\x1f\x7f]/.test(text));
  return text.trim();
}
function relative(path: string) {
  check(typeof path === 'string' && path.length <= 512 && !/[\\\x00-\x1f\x7f]/.test(path) &&
    !path.split('/').some(part => !part || part === '..' || part === '.' || /^\.git$/i.test(part)));
  return path;
}
function layoutOf(value: Layout) {
  const result = { ...defaultLayout };
  for (const key of ['left', 'right', 'bottom'] as const) {
    check(Number.isSafeInteger(value[key]) && value[key] > 0 && value[key] <= 32768 && typeof value[key + 'Open' as keyof Layout] === 'boolean');
    result[key] = value[key];
    const field = (key + 'Open') as 'leftOpen' | 'rightOpen' | 'bottomOpen';
    result[field] = value[field];
  }
  if (value.leftTab && ['files', 'git', 'search'].includes(value.leftTab)) result.leftTab = value.leftTab;
  if (Array.isArray(value.rightOrder) && value.rightOrder.slice().sort().join() === 'details,files,review' &&
    value.rightOrder.length === 3 && value.rightOrder.every(item => typeof item === 'string')) result.rightOrder = [...value.rightOrder];
  return result;
}

// Indices refer only to the exported folder list. Never serialize live checkout IDs, buffers or launch arguments.
export function parseProfile(input: string): Profile {
  check(input.length < 1048576);
  const data = JSON.parse(input);
  check(data && Array.isArray(data.folders) && data.folders.length <= 500);
  if (data.format === undefined) {
    return parseProfile(JSON.stringify({ format: 1, name: '', layout: defaultLayout, shells: [], tabs: [],
      folders: data.folders.map((f: { name?: string; path: string }) => ({
        name: f.name || f.path.split(/[\\/]/).at(-1), parent: null,
      })), groups: [{ name: '', ids: data.folders.map((_: unknown, i: number) => i), collapsed: false }] }));
  }
  const doc: Profile = data;
  check(doc.format === 1 && Array.isArray(doc.groups) && doc.groups.length <= 500 &&
    Array.isArray(doc.tabs) && doc.tabs.length <= 500 && Array.isArray(doc.shells) && doc.shells.length <= 100);
  const index = (i: number) => { check(Number.isSafeInteger(i) && i >= 0 && i < doc.folders.length); return i; };
  const folders = doc.folders.map(({ name, parent }) => {
    check(parent === null || doc.folders[index(parent)]!.parent === null);
    return { name: clean(name, 255), parent };
  });
  const groups = doc.groups.map(g => {
    check(Array.isArray(g.ids) && typeof g.collapsed === 'boolean');
    return { name: clean(g.name), collapsed: g.collapsed, ids: g.ids.map(index) };
  });
  const ids = groups.flatMap(g => g.ids);
  check(groups.at(-1)?.name === '' && new Set(groups.map(g => g.name)).size === groups.length &&
    ids.length === new Set(ids).size && ids.every(i => folders[i]?.parent === null) && ids.length === folders.filter(f => f.parent === null).length);
  const tabs = doc.tabs.map(tab => ({ project: index(tab.project), path: relative(tab.path), pinned: !!tab.pinned, closed: !!tab.closed }));
  check(!tabs.some(tab => /(^|\/)\.env($|[.-])/i.test(tab.path)));
  check(new Set(tabs.map(tab => JSON.stringify([tab.project, tab.path]))).size === tabs.length);
  const shells = doc.shells.map(s => ({ project: index(s.project), name: clean(s.name, 60), relative: s.relative === '' ? '' : relative(s.relative) }));
  const selected = doc.selected === undefined ? undefined : index(doc.selected);
  const file = tabs.find(t => t.project === selected && t.path === doc.file && !t.closed)?.path;
  return { format: 1, name: clean(doc.name), layout: layoutOf(doc.layout), folders, groups, tabs, shells, selected, file };
}

export function captureProfile(name: string, projects: Project[], groups: ProjectGroup[], tabs: FileTab[],
  layout: Layout, sessions: TerminalSession[], selected?: number, file?: string): BoundProfile {
  const slot = (id: number) => projects.findIndex(p => p.id === id);
  const folders = projects.map(p => ({ name: p.name, parent: p.parent ? slot(p.parent) : null }));
  const shells = sessions.flatMap(s => {
    if (s.service || !s.project) return [];
    const project = slot(s.project);
    const root = projects[project]?.path;
    if (!root || (s.path !== root && !s.path.startsWith(root + '/'))) return [];
    return [{ project, name: s.name ?? '', relative: s.path.slice(root.length + 1) }];
  });
  return { roots: projects.map(p => p.path), profile: parseProfile(JSON.stringify({
    format: 1, name, folders, layout, shells, selected: selected && slot(selected) >= 0 ? slot(selected) : undefined, file,
    groups: groups.map(g => ({ ...g, ids: g.ids.map(slot) })),
    tabs: tabs.filter(tab => slot(tab.project) >= 0 && !/(^|\/)\.env($|[.-])/i.test(tab.path)).map(tab =>
      ({ project: slot(tab.project), path: tab.path, pinned: tab.pinned, closed: tab.closed })),
  })) };
}

export function resolveProfile({ profile, roots }: BoundProfile, registered: Project[]) {
  const projects = roots.map(path => registered.find(p => p.path === path && p.state !== 'missing'));
  check(roots.length === profile.folders.length && new Set(roots).size === roots.length);
  profile.folders.forEach(({ parent }, i) => {
    check(projects[i] && projects[i]!.parent === (parent === null ? null : projects[parent]?.id));
  });
  const key = (n: number) => projects[n]!.id;
  const groups = profile.groups.map(g => ({ ...g, ids: g.ids.map(key) }));
  return {
    groups, layout: profile.layout, file: profile.file,
    selected: profile.selected === undefined ? undefined : key(profile.selected),
    projects: projects.map(p => ({ ...p!, group: groups.find(g => g.ids.includes(p!.parent ?? p!.id))?.name ?? '' })),
    tabs: profile.tabs.map(t => ({ ...t, project: key(t.project) })),
    shells: profile.shells.map(s => ({ ...s, project: key(s.project) })),
  };
}

// A dropped path is only a candidate. Bind through the same registry as the folder picker.
export function addFolders(row: BoundProfile, paths: string[], registered: Project[]) {
  const roots = [...row.roots];
  const folders = [...row.profile.folders];
  const ids: number[] = [];
  for (const path of new Set(paths)) {
    if (roots.includes(path)) continue;
    const root = registered.find(p => p.path === path && !p.parent && p.state !== 'missing');
    check(root);
    const index = folders.length;
    ids.push(index);
    folders.push({ name: root.name, parent: null });
    roots.push(path);
    for (const child of registered.filter(p => p.parent === root.id && p.state !== 'missing')) {
      if (roots.includes(child.path)) continue;
      folders.push({ name: child.name, parent: index });
      roots.push(child.path);
    }
  }
  check(folders.length <= 500);
  const groups = row.profile.groups.map(g => g.name ? g : { ...g, ids: [...g.ids, ...ids] });
  return { roots, profile: { ...row.profile, folders, groups } };
}
