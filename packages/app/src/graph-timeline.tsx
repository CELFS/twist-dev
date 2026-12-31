import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { reportGitError, workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphBoundary, GraphEntry, GraphPage } from '@twist/types';
import { Loading } from '@twist/ui';
import { graphLanes } from './graph-lanes';

export interface Boundary extends GraphBoundary { revision: string; next?: Record<string, string> }
type Batch = Pick<GraphPage, 'entries' | 'more'> & { boundary: GraphBoundary };
type Layout = ReturnType<typeof graphLanes>;
const overscan = 10;
const windowSize = 5;

function after(boundary: GraphBoundary, layout: Layout) {
  return { page: boundary.page + 1, lanes: layout.next, colors: layout.colors };
}

export function GraphTimeline({ id, version, scope, rowHeight, data, seed, resume, offset, selected, paused, trail, remember,
  track, position, select, children }: {
  id: number; version: string; scope: string; rowHeight: number; data: GraphPage; seed: GraphBoundary; resume?: GraphBoundary;
  offset?: number; selected?: string; paused: boolean; trail: Map<number, Boundary>;
  remember: (boundary: Boundary, entries: GraphEntry[]) => void;
  track: (page: number) => string | undefined;
  position: (boundary: GraphBoundary, top: number) => void;
  select: (boundary: GraphBoundary, entry: GraphEntry) => void;
  children: (entry: GraphEntry, boundary: GraphBoundary, graph: Layout, index: number,
    step: (event: React.KeyboardEvent) => void) => React.ReactNode;
}) {
  const { t } = useLocale();
  const { pageSize, revision } = data;
  const [start] = useState(() => ({ boundary: resume ?? seed, offset, selected }));
  const [batches, setBatches] = useState<Batch[]>(() => start.boundary.page === seed.page ?
    [{ boundary: start.boundary, entries: data.entries, more: data.more }] : []);
  const scroll = useRef<HTMLDivElement>(null);
  const [viewport, measure] = useState({ top: 0, height: 0 });
  const [error, fail] = useState(false);
  const [pending, request] = useState<number>();
  const [focused, focus] = useState<number>();
  const lastHeight = useRef(rowHeight);
  const origin = useRef<number>(undefined);
  const deferred = useRef<number>(undefined);
  const previousSelection = useRef(selected);
  const first = batches[0];
  const last = batches.at(-1);
  const begin = (first?.boundary.page ?? start.boundary.page) * pageSize;
  const count = last ? (batches.length - 1) * pageSize + last.entries.length : 0;
  const tip = track(begin / pageSize);
  const layouts = useMemo(() => {
    let active = tip;
    try {
      const parts = batches.map(({ entries, boundary }) => {
        const layout = graphLanes(entries, boundary.lanes, boundary.colors, active);
        active = layout.track;
        return layout;
      });
      // Use one horizontal scale for connecting lanes across page boundaries.
      const width = Math.max(1, ...parts.map(part => part.width));
      return parts.map(part => ({ ...part, width }));
    } catch { return undefined; }
  }, [batches, tip]);

  useLayoutEffect(() => {
    if (!selected || !layouts) return;
    for (const { boundary, entries } of batches) {
      if (entries.some(item => item.oid === selected)) remember({ ...boundary, revision }, entries);
    }
  }, [batches, selected, layouts]);

  function update(node: HTMLDivElement) {
    const top = Math.max(0, node.scrollTop);
    const height = node.clientHeight;
    const batch = batches[Math.floor(top / rowHeight / pageSize)];
    if (batch) position(batch.boundary, top % (rowHeight * pageSize));
    measure(old => old.top === top && old.height === height ? old : { top, height });
  }
  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node || !first || error) return;
    // The commit range has its own pagination. Restore only the graph boundary from the trail.
    // Keep the same commit at the same pixel when prepending or dropping a batch.
    if (origin.current === undefined) {
      const row = first.entries.findIndex(item => item.oid === start.selected);
      node.scrollTop = start.offset ?? Math.max(0, row * rowHeight - node.clientHeight / 2);
      if (first.more && start.offset !== undefined && start.offset > node.scrollTop + 1) deferred.current = node.scrollTop;
    } else {
      if (deferred.current === node.scrollTop && batches.length > 1) node.scrollTop = start.offset!;
      deferred.current = undefined;
      if (origin.current !== begin) node.scrollTop += (origin.current - begin) * rowHeight;
    }
    if (lastHeight.current !== rowHeight) {
      node.scrollTop = viewport.top * rowHeight / lastHeight.current;
      lastHeight.current = rowHeight;
    }
    origin.current = begin;
    update(node);
    const observer = new ResizeObserver(() => update(node));
    observer.observe(node);
    return () => observer.disconnect();
  }, [batches, error, rowHeight]);

  useLayoutEffect(() => {
    if (previousSelection.current === selected) return;
    previousSelection.current = selected;
    scroll.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  const margin = Math.min(pageSize * rowHeight / 2, Math.max(18 * rowHeight, viewport.height * 0.75));
  const top = viewport.top + ((origin.current ?? begin) - begin) * rowHeight;
  const up = first && first.boundary.page > 0 && top < margin;
  const down = last?.more && count * rowHeight - top - viewport.height < margin;
  const direction = !first ? 0 : pending !== undefined && pending < begin ? -1 :
    pending !== undefined && pending >= begin + count ? 1 : up ? -1 : down ? 1 : undefined;
  useLayoutEffect(() => {
    if (paused || error || !layouts || direction === undefined || (first && !viewport.height)) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function read(page: number, scan = false) {
      const part = await workspaceRequest<GraphPage>(routes.git, id,
        { action: 'viewGraph', version, scope, page: String(page), ...(scan ? { scan: '1' } : {}) }, signal);
      signal.throwIfAborted();
      if (part.revision !== revision || part.pageSize !== pageSize || !part.entries.length ||
        (part.more && part.entries.length % pageSize)) throw new Error('graphMoved');
      return part;
    }
    async function load() {
      let boundary = start.boundary;
      if (direction === 1 && last) boundary = after(last.boundary, layouts!.at(-1)!);
      if (direction === -1 && first) {
        // Bookmarks survive a new window, but the page trail is session-local.
        // Rebuild missing lane boundaries from the nearest verified page.
        const goal = first.boundary.page - 1;
        boundary = { page: 0, lanes: [] };
        for (const saved of trail.values()) {
          if (saved.revision === revision && saved.page <= goal && saved.page >= boundary.page)
            boundary = { page: saved.page, lanes: saved.lanes, colors: saved.colors };
        }
        while (boundary.page < goal) {
          const part = await read(boundary.page, true);
          for (let i = 0; i < part.entries.length && boundary.page < goal; i += pageSize) {
            const entries = part.entries.slice(i, i + pageSize);
            remember({ ...boundary, revision }, entries);
            boundary = after(boundary, graphLanes(entries, boundary.lanes, boundary.colors));
          }
        }
      }
      const { entries, more } = boundary.page === seed.page ? data : await read(boundary.page);
      signal.throwIfAborted();
      if (direction === -1 && (!more || entries.length !== pageSize)) throw new Error('graphMoved');
      remember({ ...boundary, revision }, entries);
      const batch = { boundary, entries, more };
      setBatches(direction === -1 ? [batch, ...batches].slice(0, windowSize) : [...batches, batch].slice(-windowSize));
    }
    void load().catch(reason => {
      if (!signal.aborted) { reportGitError(id, reason); fail(true); request(undefined); }
    });
    return () => controller.abort();
  }, [id, version, revision, batches, paused, direction, !!viewport.height, error]);

  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node || paused || pending === undefined) return;
    const index = pending - begin;
    const batch = batches[Math.floor(index / pageSize)];
    const entry = batch?.entries[index % pageSize];
    if (!batch || !entry) return;
    const top = index * rowHeight;
    if (top < node.scrollTop) node.scrollTop = top;
    else if (top + rowHeight > node.scrollTop + node.clientHeight) node.scrollTop = top + rowHeight - node.clientHeight;
    update(node);
    node.querySelector<HTMLButtonElement>('[data-row="' + pending + '"] .graph-node')?.focus({ preventScroll: true });
    select(batch.boundary, entry);
    request(undefined);
  }, [pending, batches, paused]);

  function step(event: React.KeyboardEvent, index: number) {
    if (paused || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 :
      event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : undefined;
    if (target === undefined) return;
    event.preventDefault();
    if (begin + target >= 0 && (target < count || last?.more) && !error) request(begin + target);
  }

  if (error) return null;
  if (!layouts) return <p className="error" role="alert">{t('graphWide')}</p>;
  if (!first) return <Loading label={t('loading')} />;
  const from = Math.max(0, Math.floor(viewport.top / rowHeight) - overscan);
  const to = Math.min(count, Math.ceil((viewport.top + viewport.height) / rowHeight) + overscan);
  const indexes = new Set<number>();
  for (let i = from; i < to; i++) indexes.add(i);
  for (const row of [focused, pending]) if (row !== undefined && row >= begin && row < begin + count) indexes.add(row - begin);
  return <div ref={scroll} className="graph-rows custom-scrollbar" onScroll={event => update(event.currentTarget)}>
    <div className="relative" style={{ height: count * rowHeight }}>
      {[...indexes].sort((a, b) => a - b).map(index => {
        const slot = Math.floor(index / pageSize);
        const batch = batches[slot]!;
        const entry = batch.entries[index % pageSize]!;
        return <div key={entry.oid} className="graph-line" data-row={begin + index} style={{ top: index * rowHeight, height: rowHeight }}
          onFocus={() => focus(begin + index)} onBlur={() => focus(undefined)} aria-current={selected === entry.oid}>
          {children(entry, batch.boundary, layouts[slot]!, index % pageSize, event => step(event, index))}
        </div>;
      })}
    </div>
  </div>;
}
