import type { EditorPosition, DiffPosition, WorkspaceView, WorkbenchLocation } from '@twist/types';

export type Source = NonNullable<WorkspaceView['source']>;
export type EditorJump = EditorPosition | { match?: string; lineNumber: number; column: number; endLine?: number; endColumn?: number };
export type OpenDefinition = (path: string, point: { lineNumber: number; column: number }) => void;
type Location = Pick<WorkbenchLocation, 'selected' | 'source'> & { editor?: EditorPosition; position: { current: DiffPosition } };
export type Direction = 'back' | 'forward';

function location({ selected, source, diff }: WorkbenchLocation): Location {
  return { selected, source, position: { current: diff ?? {} } };
}

function same(a: Location, b: Location) {
  if (a.selected !== b.selected) return false;
  const left = a.source;
  const right = b.source;
  if (left === right) return true;
  if (left?.kind === 'file') return right?.kind === 'file' && left.path === right.path;
  if (left?.kind === 'diff') return right?.kind === 'diff' && left.draft === right.draft &&
    left.path === right.path && left.side === right.side;
  if (left?.kind === 'history') return right?.kind === 'history' && left.history === right.history &&
    left.target === right.target && left.file === right.file && left.logPage === right.logPage;
  return left?.kind === right?.kind;
}

export function comparison(source?: Source) {
  return source?.kind === 'history' || source?.kind === 'diff' ? source : undefined;
}

export function navigation(view: WorkbenchLocation & Pick<WorkspaceView, 'trail'> = {}) {
  const current = location(view);
  const comparisons = new Map<number, Location>();
  for (const entry of view.trail?.comparisons ?? []) {
    if (entry.selected && comparison(entry.source)) comparisons.set(entry.selected, location(entry));
  }
  if (current.selected && comparison(current.source)) comparisons.set(current.selected, current);
  function restore(entry: WorkbenchLocation) {
    const saved = entry.selected && comparisons.get(entry.selected);
    const next = location(entry);
    return saved && same(saved, next) ? saved : next;
  }
  return { current, comparisons, back: view.trail?.back.map(restore) ?? [], forward: view.trail?.forward.map(restore) ?? [] };
}
type Navigation = ReturnType<typeof navigation>;

export function trail({ back, forward, comparisons }: Navigation, privateFile: string) {
  function snapshot(entries: Location[]) {
    return entries.filter(({ source }) => !source || !('path' in source) || source.path !== privateFile)
      .map(({ selected, source, position }) => ({ selected, source, diff: comparison(source) ? position.current : undefined }));
  }
  return { back: snapshot(back), forward: snapshot(forward), comparisons: snapshot([...comparisons.values()]) };
}

// Each comparison owns its scroll ref. Switching views must not reset an outgoing diff during cleanup.
export function visitLocation(nav: Navigation, next: WorkbenchLocation, direction?: Direction,
  editor?: EditorPosition, definition = false): Navigation {
  const candidate = location(next);
  if (!direction && !definition && same(nav.current, candidate)) return nav;
  // Each visit owns its position, even when several jumps use the same open tab.
  const outgoing = editor ? { ...nav.current, editor } : nav.current;
  const comparisons = new Map(nav.comparisons);
  const saved = next.selected && comparisons.get(next.selected);
  const current = direction ? nav[direction].at(-1) : saved && same(saved, candidate) ? saved : candidate;
  if (!current) return nav;
  if (current.selected && comparison(current.source)) comparisons.set(current.selected, current);
  return { current, comparisons,
    back: direction === 'back' ? nav.back.slice(0, -1) : [...nav.back.slice(-99), outgoing],
    forward: direction === 'back' ? [...nav.forward.slice(-99), outgoing] :
      direction === 'forward' ? nav.forward.slice(0, -1) : [],
  };
}

export function removeLocations(nav: Navigation, remove: (source: Source | undefined, id?: number) => boolean,
  fallback?: Source): Navigation {
  const keep = (entry: Location) => !remove(entry.source, entry.selected);
  const comparisons = new Map([...nav.comparisons].filter(([, entry]) => keep(entry)));
  const { selected } = nav.current;
  const saved = selected && comparisons.get(selected);
  const current = keep(nav.current) ? nav.current : saved && fallback === saved.source ? saved : location({ selected, source: fallback });
  function prune(entries: Location[]) {
    const kept: Location[] = [];
    for (const entry of entries) {
      if (keep(entry) && (entry.editor || !kept.length || !same(kept.at(-1)!, entry))) kept.push(entry);
    }
    if (kept.length && !kept.at(-1)!.editor && same(kept.at(-1)!, current)) kept.pop();
    return kept;
  }
  return { current, comparisons, back: prune(nav.back), forward: prune(nav.forward) };
}
