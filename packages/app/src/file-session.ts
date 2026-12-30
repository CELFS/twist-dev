import type { EditorPosition, OpenFile, Project, WorkbenchLocation } from '@twist/types';
import { fileTab, rememberedPins, type FileTab } from './file-tabs';

const currentSpace = 'twist.files.workspace';

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function lastWorkspace() {
  try {
    const name = sessionStorage.getItem(currentSpace);
    if (name !== null) return name;
  } catch {}
  return read(currentSpace) ?? '';
}

// A window with an older view must not restore tabs that another window closed.
function record(key: string) {
  let value = read(key);
  try {
    const local = sessionStorage.getItem(key);
    if (local !== null) value = local;
  } catch {}
  let previous: string | null = null;
  return {
    value,
    changed: () => previous !== null,
    write(next: string) {
      if (previous === next) return;
      previous = next;
      try { sessionStorage.setItem(key, next); } catch {}
      try {
        if (next === value || read(key) !== value) return;
        localStorage.setItem(key, next);
        value = next;
      } catch {}
    },
  };
}

function valid(path: unknown): path is string {
  return typeof path === 'string' && !!path && !/[\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path) &&
    !path.split('/').some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part));
}

// Persist only editor coordinates. Model contents and draft state stay in the window.
function coordinates(value?: EditorPosition) {
  if (!value) return;
  const { lineNumber, column, top, left } = value;
  if (Number.isSafeInteger(lineNumber) && lineNumber > 0 && Number.isSafeInteger(column) && column > 0 &&
    Number.isFinite(top) && top >= 0 && Number.isFinite(left) && left >= 0) return { lineNumber, column, top, left };
}

const privatePath = /(^|\/)\.env($|[.-])/i;

function restore(project: number, data: string) {
  const result: FileTab[] = [];
  try {
    const items: OpenFile[] = JSON.parse(data);
    if (!Array.isArray(items)) return result;
    const paths = new Set<string>();
    let hasPreview = false;
    for (const item of items) {
      if (!item || !valid(item.path) || paths.has(item.path) || (item.closed && !item.pinned)) continue;
      paths.add(item.path);
      const order: OpenFile['order'] = {};
      for (const list of ['strip', 'opened', 'pinned'] as const) {
        const n = item.order?.[list];
        if (n && Number.isSafeInteger(n) && n > 0) order[list] = n;
      }
      const tab = fileTab({ project, path: item.path, order: Object.keys(order).length ? order : undefined, pinned: !!item.pinned, closed: !!item.closed,
        editor: privatePath.test(item.path) ? undefined : coordinates(item.editor), preview: !hasPreview && !!item.preview });
      hasPreview ||= tab.preview;
      result.push(tab);
    }
  } catch {}
  return result;
}

// Store only relative paths and presentation state. Reopen through the normal file reader.
export function fileSession(name: string, projects: Project[], initial: FileTab[], selected?: number, path?: string, replace = false) {
  const workspace = record(currentSpace);
  workspace.write(name);
  const selection = record('twist.files.selection:' + name);
  const overview = record('twist.files.overview:' + name);
  let listTop = 0;
  let wrapped = false;
  if (!replace && overview.value) {
    try {
      const saved = JSON.parse(overview.value);
      if (Number.isFinite(saved.listTop) && saved.listTop >= 0) listTop = saved.listTop;
      wrapped = saved.wrapped === true;
    } catch {}
  }
  const trees = new Map<number, { store: ReturnType<typeof record>; folders: Set<string> }>();
  const records = new Map<number, { path: string; store: ReturnType<typeof record>; view: ReturnType<typeof record> }>();
  function tree(id?: number) {
    if (!id) return;
    const cached = trees.get(id);
    if (cached) return cached;
    const root = records.get(id)?.path;
    if (!root) return;
    const store = record('twist.files.tree:' + JSON.stringify([name, id, root]));
    let folders = new Set<string>();
    try {
      const paths = JSON.parse(store.value ?? '[]');
      if (Array.isArray(paths)) folders = new Set(paths.filter(valid));
    } catch {}
    const entry = { store, folders };
    trees.set(id, entry);
    return entry;
  }
  const folders = {
    read: (id?: number) => tree(id)?.folders ?? new Set<string>(),
    save(id: number | undefined, expanded: Set<string>) {
      const entry = tree(id);
      if (entry && entry.folders !== expanded) {
        entry.folders = expanded;
        entry.store.write(JSON.stringify([...expanded]));
      }
    },
  };
  const tabs: FileTab[] = [];
  function connect(project: Project, seed: FileTab[], override: boolean) {
    const { id, path: root } = project;
    if (records.has(id)) return [];
    const store = record('twist.files.tabs:' + JSON.stringify([name, id, root]));
    const view = record('twist.files.view:' + JSON.stringify([name, id, root]));
    records.set(id, { path: root, store, view });
    if (!override && store.value !== null) return restore(id, store.value);
    const local = seed.filter(item => item.project === id);
    if (!override) {
      for (const pin of rememberedPins(id, root)) {
        if (!valid(pin.path)) continue;
        const existing = local.find(t => t.path === pin.path);
        if (existing) { existing.pinned = true; existing.preview = false; }
        else local.push(pin);
      }
    }
    let rank = 0;
    for (const item of local) {
      if (item.pinned && !item.order?.pinned) item.order = { ...item.order, pinned: ++rank };
    }
    return local;
  }
  for (const project of projects) tabs.push(...connect(project, initial, replace));
  let missingSelection = false;
  if (!replace && selection.value) {
    try {
      const [id, root, file] = JSON.parse(selection.value);
      selected = records.has(id) && records.get(id)?.path === root ? id : undefined;
      missingSelection = !!id && !selected;
      path = file;
    } catch {}
  }
  const file = tabs.find(t => t.project === selected && t.path === path && !t.closed && !privatePath.test(t.path))?.path;
  return {
    tabs, selected, file, folders, listTop, wrapped,
    view(id: number) {
      const saved = records.get(id)?.view.value;
      if (!replace && saved) {
        try {
          const { file, graph, treeTop, bottom } = JSON.parse(saved);
          const path = valid(file) && !privatePath.test(file) && tabs.some(t => t.project === id && !t.closed && t.path === file) ? file : undefined;
          return { last: path ? { kind: 'file' as const, path } : graph === true ? { kind: 'graph' as const } : undefined,
            treeTop: Number.isFinite(treeTop) && treeTop >= 0 ? Number(treeTop) : 0,
            bottom: bottom === 'tasks' || bottom === 'terminal' ? String(bottom) : undefined };
        } catch {}
      }
    },
    remember(id: number | undefined, source: WorkbenchLocation['source'], treeTop: number, bottom: string, listTop: number, wrapped: boolean) {
      overview.write(JSON.stringify({ listTop, wrapped }));
      if (id) records.get(id)?.view.write(JSON.stringify({
        file: source?.kind === 'file' && !privatePath.test(source.path) ? source.path : undefined,
        graph: source?.kind === 'graph', treeTop, bottom,
      }));
    },
    connect(projects: Project[]) {
      for (const id of trees.keys()) if (!projects.some(p => p.id === id)) trees.delete(id);
      return projects.flatMap(p => connect(p, [], false));
    },
    save(all: FileTab[], active: number | undefined, source: string | undefined) {
      const groups = new Map<number, FileTab[]>();
      for (const item of all) {
        const list = groups.get(item.project) ?? [];
        list.push(item);
        groups.set(item.project, list);
      }
      for (const [id, { store }] of records) {
        const items = groups.get(id) ?? [];
        if (!replace && !items.length && store.value === null && !store.changed()) continue;
        store.write(JSON.stringify(items.map(({ path, pinned, closed, preview, order, position }) => ({
          path, pinned, closed, preview, order, editor: closed || privatePath.test(path) ? undefined : coordinates(position.current),
        }))));
      }
      const root = active && records.get(active)?.path;
      if (root || (!active && !missingSelection)) {
        missingSelection = false;
        selection.write(JSON.stringify([active, root, source && !privatePath.test(source) ? source : undefined]));
      }
      workspace.write(name);
    },
  };
}
