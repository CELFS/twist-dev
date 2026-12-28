import type { OpenFile, Project } from '@twist/types';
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
  let previous = value;
  return {
    value,
    changed: () => previous !== null,
    write(next: string) {
      if (previous === next) return;
      previous = next;
      try {
        if (read(key) !== value) return;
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
        preview: !hasPreview && !!item.preview });
      hasPreview ||= tab.preview;
      result.push(tab);
    }
  } catch {}
  return result;
}

// Store only relative paths and presentation state. Reopen through the normal file reader.
export function fileSession(name: string, projects: Project[], initial: FileTab[], selected?: number, path?: string, replace = false) {
  const workspace = record(currentSpace);
  try { sessionStorage.setItem(currentSpace, name); } catch {}
  const selection = record('twist.files.selection:' + name);
  const records = new Map<number, { path: string; store: ReturnType<typeof record> }>();
  const tabs: FileTab[] = [];
  function connect(project: Project, seed: FileTab[], override: boolean) {
    const { id, path: root } = project;
    if (records.has(id)) return [];
    const store = record('twist.files.tabs:' + JSON.stringify([name, id, root]));
    records.set(id, { path: root, store });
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
  const file = tabs.find(t => t.project === selected && t.path === path && !t.closed)?.path;
  return {
    tabs, selected, file,
    connect(projects: Project[]) { return projects.flatMap(p => connect(p, [], false)); },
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
        store.write(JSON.stringify(items.map(({ path, pinned, closed, preview, order }) => ({ path, pinned, closed, preview, order }))));
      }
      const root = active && records.get(active)?.path;
      if (root || (!active && !missingSelection)) {
        missingSelection = false;
        selection.write(JSON.stringify([active, root, source]));
      }
      workspace.write(name);
    },
  };
}
