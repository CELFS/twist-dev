import { defaultLayout } from '@twist/core';
import type { Layout, OpenFile, Project, ProjectGroup, TerminalSession } from '@twist/types';
import { withGroup } from './group-order';
import type { FileTab } from './file-tabs';

interface Folder { name: string; parent: number | null }
interface Shell { project: number; name: string; relative: string }
interface Tab { project: number; path: string; pinned: boolean; closed: boolean; preview?: boolean; order?: OpenFile['order'] }
export interface WorkspacePanels { right: string; bottom: string; expanded: number[]; filter: string }
export interface Profile {
  format: 1; name: string; folders: Folder[]; groups: ProjectGroup[]; tabs: Tab[]; shells: Shell[];
  layout: Layout; selected?: number; file?: string; panels?: WorkspacePanels;
}
export interface BoundProfile { profile: Profile; roots: string[]; ids?: number[]; revision?: number }

const environment = /(^|\/)\.env($|[.-])/i;

function check(value: unknown): asserts value {
  if (!value) throw new Error('workspaceInvalid');
}
function clean(text: string, limit = 100) {
  check(typeof text === 'string' && text.length <= limit && !/[\x00-\x1f\x7f]/.test(text));
  return text.trim();
}
function relative(path: string) {
  check(typeof path === 'string' && path.length <= 512 && !/^[a-z]:/i.test(path) &&
    !/[\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) && !environment.test(path) &&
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
  if (Array.isArray(value.rightOrder) && ['details,files,review', 'details,files,records,review'].includes(value.rightOrder.slice().sort().join()) &&
    [3, 4].includes(value.rightOrder.length) && value.rightOrder.every(item => typeof item === 'string')) result.rightOrder = [...value.rightOrder];
  return result;
}

export function workspacePanels({ right, bottom, expanded, filter }: WorkspacePanels, groups: ProjectGroup[]) {
  check(['details', 'review', 'files', 'records'].includes(right) && ['terminal', 'logs', 'tasks'].includes(bottom) &&
    Array.isArray(expanded));
  const roots = new Set(groups.flatMap(group => group.ids));
  return { right, bottom: bottom === 'logs' ? 'terminal' : bottom, expanded: [...new Set(expanded)].filter(id => roots.has(id)),
    filter: groups.some(g => g.name === filter) ? filter : '' };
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
  check(groups.at(-1)?.name === '' && !groups.at(-1)?.collapsed && new Set(groups.map(g => g.name)).size === groups.length &&
    ids.length === new Set(ids).size && ids.every(i => folders[i]?.parent === null) && ids.length === folders.filter(f => f.parent === null).length);
  const previews = new Set<number>();
  const tabs = doc.tabs.map(tab => {
    const project = index(tab.project);
    check(!tab.closed || tab.pinned);
    if (tab.preview) {
      check(!tab.pinned && !previews.has(project));
      previews.add(project);
    }
    const order: OpenFile['order'] = {};
    for (const list of ['strip', 'opened', 'pinned'] as const) {
      const rank = tab.order?.[list];
      if (rank && Number.isSafeInteger(rank) && rank > 0) order[list] = rank;
    }
    return { project, path: relative(tab.path), pinned: !!tab.pinned, closed: !!tab.closed,
      preview: !!tab.preview, order: Object.keys(order).length ? order : undefined };
  });
  check(new Set(tabs.map(tab => JSON.stringify([tab.project, tab.path]))).size === tabs.length);
  const shells = doc.shells.map(s => ({ project: index(s.project), name: clean(s.name, 60), relative: s.relative === '' ? '' : relative(s.relative) }));
  const selected = doc.selected === undefined ? undefined : index(doc.selected);
  const file = tabs.find(t => t.project === selected && t.path === doc.file && !t.closed)?.path;
  let panels: WorkspacePanels | undefined;
  if (doc.panels) {
    const { expanded } = doc.panels;
    check(Array.isArray(expanded) && expanded.length <= folders.length && expanded.every(i => folders[index(i)]!.parent === null));
    panels = workspacePanels(doc.panels, groups);
  }
  return { format: 1, name: clean(doc.name), layout: layoutOf(doc.layout), folders, groups, tabs, shells, selected, file, panels };
}

export function captureProfile(name: string, projects: Project[], groups: ProjectGroup[], tabs: FileTab[],
  layout: Layout, sessions: TerminalSession[], selected?: number, file?: string, panels?: WorkspacePanels): BoundProfile {
  const slot = (id: number) => projects.findIndex(p => p.id === id);
  const folders = projects.map(p => ({ name: p.name, parent: p.parent ? slot(p.parent) : null }));
  const shells = sessions.flatMap(s => {
    if (s.service || s.install || !s.project) return [];
    const project = slot(s.project);
    const root = projects[project]?.path;
    if (!root) return [];
    const separator = root.includes('\\') ? '\\' : '/';
    if (s.path !== root && !s.path.startsWith(root + separator)) return [];
    const relative = s.path.slice(root.length + 1).split(separator).join('/');
    return environment.test(relative) ? [] : [{ project, name: s.name ?? '', relative }];
  });
  return { roots: projects.map(p => p.path), ids: projects.map(p => p.id), profile: parseProfile(JSON.stringify({
    format: 1, name, folders, layout, shells, selected: selected && slot(selected) >= 0 ? slot(selected) : undefined, file,
    panels: panels && { ...panels, expanded: panels.expanded.map(slot).filter(i => i >= 0 && !projects[i]!.parent) },
    groups: groups.map(g => ({ ...g, ids: g.ids.map(slot) })),
    tabs: tabs.filter(tab => slot(tab.project) >= 0 && !environment.test(tab.path)).map(tab =>
      ({ project: slot(tab.project), path: tab.path, pinned: tab.pinned, closed: tab.closed, preview: tab.preview, order: tab.order })),
  })) };
}

export function resolveProfile({ profile, roots, ids, revision }: BoundProfile, registered: Project[]) {
  const projects = roots.map((path, i) => registered.find(p => p.path === path && (!ids || ids[i] === p.id) && p.state !== 'missing'));
  check(roots.length === profile.folders.length && new Set(roots).size === roots.length);
  profile.folders.forEach(({ parent }, i) => {
    check(projects[i] && projects[i]!.parent === (parent === null ? null : projects[parent]?.id));
  });
  const key = (n: number) => projects[n]!.id;
  const groups = profile.groups.map(g => ({ ...g, ids: g.ids.map(key) }));
  return {
    groups, layout: profile.layout, file: profile.file, revision,
    panels: profile.panels && { ...profile.panels, expanded: profile.panels.expanded.map(key) },
    selected: profile.selected === undefined ? undefined : key(profile.selected),
    projects: projects.map(p => ({ ...p!, group: groups.find(g => g.ids.includes(p!.parent ?? p!.id))?.name ?? '' })),
    tabs: profile.tabs.map(t => ({ ...t, project: key(t.project) })),
    shells: profile.shells.map(s => ({ ...s, project: key(s.project) })),
  };
}

// A dropped path is only a candidate. Bind through the same registry as the folder picker.
export function addFolders(row: BoundProfile, paths: string[], registered: Project[], group = '') {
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
  const groups = withGroup(row.profile.groups, group).map(g => g.name !== group ? g : { ...g, ids: [...g.ids, ...ids] });
  return { ...row, roots, ids: row.ids && roots.map((path, i) => row.ids![i] ?? registered.find(p => p.path === path)!.id),
    profile: { ...row.profile, folders, groups } };
}
