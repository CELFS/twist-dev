import { useLayoutEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphPage } from '@twist/types';
import { IconButton } from '@twist/ui';
import { graphLanes } from './graph-lanes';

interface Boundary { page: number; lanes: string[]; colors?: number[]; revision: string }
interface Cursor extends Boundary { offset: number }

// Walk the same revision order as the graph. Filtering the log first would lose lane boundaries.
export async function findCommit(id: number, version: string, scope: string, needle: string, start: Cursor,
  remember: (page: Boundary, entries: GraphPage['entries']) => void, signal: AbortSignal, hashOnly = false) {
  const { revision } = start;
  let { page, lanes, colors, offset } = start;
  for (;;) {
    const data = await workspaceRequest<Pick<GraphPage, 'entries' | 'pageSize' | 'revision' | 'more'>>(routes.git, id,
      { action: 'viewGraph', version, scope, page: String(page), scan: '1' }, signal);
    signal.throwIfAborted();
    if (data.revision !== revision || !data.pageSize) throw new Error('staleGit');
    for (let i = 0; i < data.entries.length; i += data.pageSize) {
      const entries = data.entries.slice(i, i + data.pageSize);
      const index = entries.findIndex((entry, n) => n >= offset && (entry.oid.startsWith(needle) ||
        (!hashOnly && (entry.subject.toLowerCase().includes(needle) || entry.author.toLowerCase().includes(needle)))));
      const boundary = { page, lanes, colors, revision };
      if (index >= 0) return { boundary, oid: entries[index]!.oid, next: { ...boundary, offset: index + 1 } };
      remember(boundary, entries);
      const layout = graphLanes(entries, lanes, colors);
      lanes = layout.next;
      colors = layout.colors;
      page++;
      offset = 0;
    }
    if (!data.more) return;
  }
}

export function GraphSearch({ text, edit, id, version, scope, revision, selection, disabled, remember, locate, close }: {
  text: string; edit: (value: string) => void;
  id: number; version: string; scope: string; revision?: string; selection: object; disabled: boolean;
  remember: (page: Boundary, entries: GraphPage['entries']) => void; locate: (page: Boundary, oid: string) => void; close: () => void;
}) {
  const { t } = useLocale();
  const [next, advance] = useState<Cursor>();
  const [message, report] = useState('');
  const [pending, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  const needle = text.trim().toLowerCase();
  useLayoutEffect(() => () => active.current?.abort(), [id, version, disabled, revision, selection, text]);
  async function search() {
    if (!needle || !revision || disabled || pending) return;
    const controller = active.current = new AbortController();
    const { signal } = controller;
    wait(true);
    report('');
    const cursor = next?.revision === revision ? next : undefined;
    try {
      const hit = await findCommit(id, version, scope, needle, cursor ?? { page: 0, offset: 0, lanes: [], revision }, remember, signal);
      if (signal.aborted) return;
      advance(hit?.next);
      if (hit) locate(hit.boundary, hit.oid);
      else report(cursor ? 'graphEnd' : 'noMatches');
    } catch (error) {
      if (!signal.aborted) report(error instanceof Error ? error.message : 'gitFailed');
    } finally {
      if (controller === active.current) wait(false);
    }
  }
  return <form className="graph-marks custom-scrollbar" onSubmit={event => { event.preventDefault(); void search(); }}>
    <input autoFocus type="search" className="flex-1 min-w-0" maxLength={200} aria-label={t('findCommit')}
      placeholder={t('findCommit')} value={text} onChange={event => {
        edit(event.target.value);
        advance(undefined);
        report('');
      }} />
    <IconButton label={t(next ? 'nextCommitMatch' : 'search')} loading={pending}
      disabled={!needle || disabled || !revision} onClick={() => void search()}><Search size={14} /></IconButton>
    <IconButton label={t('close')} onClick={close}><X size={14} /></IconButton>
    {message && <span role="status">{t(message)}</span>}
  </form>;
}
