import type { Project, ProjectGroup, WorkspaceView } from '@twist/types';
import { parseProfile, resolveProfile, workspacePanels, type BoundProfile, type WorkspacePanels } from './workspace-profile';

const store = 'twist.workspaceProfiles';
const views = 'twist.workspaceViews';
const home = 'twist.defaultPanels';
const sessionOnly = -1;

export function defaultPanels(groups: ProjectGroup[]) {
  try {
    const raw = sessionStorage.getItem(home);
    if (raw) return workspacePanels(JSON.parse(raw), groups);
  } catch {}
}

export function rememberDefaultPanels(panels: WorkspacePanels) {
  try { sessionStorage.setItem(home, JSON.stringify(panels)); } catch {}
}

function entries(storage: Storage, key: string) {
  const rows: BoundProfile[] = JSON.parse(storage.getItem(key) || '[]');
  if (!Array.isArray(rows)) throw new Error('workspaceInvalid');
  return rows;
}

function read(storage: Storage, key: string) {
  return entries(storage, key).flatMap(row => {
    try {
      const { profile, roots, ids, revision } = row;
      if (!Array.isArray(roots) || !roots.every(path => typeof path === 'string')) return [];
      const valid = parseProfile(JSON.stringify(profile));
      if (!valid.name || roots.length !== valid.folders.length) return [];
      return [{ profile: valid, roots, ids, revision: revision ?? 0 }];
    } catch { return []; }
  });
}

// A window may revisit its current layout without publishing changes to another window's saved snapshot.
export function savedWorkspaces() {
  let rows: BoundProfile[] = [];
  try { rows = read(localStorage, store); } catch {}
  try {
    for (const view of read(sessionStorage, views)) {
      const i = rows.findIndex(row => row.profile.name === view.profile.name);
      if (i < 0 && view.revision === sessionOnly) rows.push(view);
      else if (rows[i]?.revision === view.revision) rows[i] = view;
    }
  } catch {}
  return rows;
}

export function rememberWorkspace(row: BoundProfile) {
  const others = entries(sessionStorage, views).filter(item => item?.profile?.name !== row.profile.name);
  sessionStorage.setItem(views, JSON.stringify([...others, row]));
}

export function saveWorkspace(row: BoundProfile, original: string, revision?: number) {
  const rows = entries(localStorage, store);
  const name = row.profile.name;
  const index = rows.findIndex(item => item?.profile?.name === name);
  const previous = rows[index];
  if (previous && (original !== name || revision !== (previous.revision ?? 0))) throw new Error('workspaceChanged');
  const next = { ...row, revision: (previous?.revision ?? 0) + 1 };
  rows[index < 0 ? rows.length : index] = next;
  localStorage.setItem(store, JSON.stringify(rows));
  return next.revision;
}

// Both clients share a registry, but their browser storage and saved workspace names are independent.
export function receiveWorkspace(view: WorkspaceView, registered: Project[]) {
  const { workspace: name, workspaceProfile: incoming } = view;
  if (!name) return;
  const local = savedWorkspaces().find(row => row.profile.name === name);
  if (!incoming) {
    if (!local) throw new Error('workspaceInvalid');
    return resolveProfile(local, registered);
  }
  const profile = parseProfile(incoming.profile);
  const { ids } = incoming;
  const roots = ids.map(id => registered.find(p => p.id === id)?.path ?? '');
  const resolved = resolveProfile({ profile, roots, ids, revision: local?.revision ?? sessionOnly }, registered);
  if (profile.name !== name || (view.selected && !ids.includes(view.selected)) ||
    view.tabs?.some(tab => !ids.includes(tab.project)) ||
    (view.source?.kind === 'history' && !ids.includes(view.source.project))) throw new Error('workspaceInvalid');
  if (local && (local.roots.length !== roots.length || resolveProfile(local, registered).projects.some(p => !ids.includes(p.id)))) {
    throw new Error('workspaceChanged');
  }
  return resolved;
}
