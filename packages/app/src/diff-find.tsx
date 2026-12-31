import { GitRequestError } from '@twist/client';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';
import type { DiffSearch } from './diff-window.js';

type Hit = { start: number; end: number; index: number };

async function findMatches(search: DiffSearch, query: string, signal: AbortSignal) {
  const pattern = new RegExp(query.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'), 'giu');
  const hits = new Map<number, Hit[]>();
  const rows: number[] = [];
  // A long source line can span several display rows, including across a page boundary.
  let line = '', first = 0, row = 0;
  const offsets: number[] = [];
  function flush() {
    let part = 0;
    for (const match of line.matchAll(pattern)) {
      const start = match.index, end = start + match[0].length;
      while (part + 1 < offsets.length && offsets[part + 1]! <= start) part++;
      const index = rows.push(first + part) - 1;
      for (let i = part; i < offsets.length && offsets[i]! < end; i++) {
        const key = first + i;
        if (!hits.has(key)) hits.set(key, []);
        hits.get(key)!.push({ start: Math.max(0, start - offsets[i]!), end: end - offsets[i]!, index });
      }
    }
    line = '';
    offsets.length = 0;
    first = row;
  }
  for await (const { text, continuation } of search.scan(signal)) {
    if (!continuation && offsets.length) flush();
    offsets.push(line.length);
    line += text;
    row++;
    if (text.endsWith('\n')) flush();
  }
  if (line) flush();
  return { count: rows.length, select(index: number) {
    search.highlight((span, row) => {
      const ranges = hits.get(row);
      if (!ranges) return;
      const text = span.textContent ?? '';
      let offset = 0;
      span.replaceChildren();
      for (const hit of ranges) {
        const mark = document.createElement('mark');
        if (hit.index === index) mark.setAttribute('aria-current', 'true');
        mark.textContent = text.slice(hit.start, hit.end);
        span.append(text.slice(offset, hit.start), mark);
        offset = hit.end;
      }
      span.append(text.slice(offset));
    }, rows[index]);
  } };
}

export function DiffFind({ search, output }: {
  search?: DiffSearch; output: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useLocale();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string>();
  const [result, setResult] = useState<Awaited<ReturnType<typeof findMatches>>>();
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    function open(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
        !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f') return;
      const view = output.current;
      const target = event.target;
      if (!view?.getClientRects().length || !(target instanceof Element)) return;
      if (target !== input.current && target.closest('input, textarea, [contenteditable=true], .monaco-editor, .terminal-workspace')) return;
      const modal = document.querySelector('[role="dialog"][data-state="open"]') ?? document.querySelector('[role="dialog"]');
      if (modal && !modal.contains(view)) return;
      if (target.closest('.editor-panel') && !view.parentElement?.contains(target)) return;
      event.preventDefault();
      setQuery(old => old ?? '');
      input.current?.select();
    }
    window.addEventListener('keydown', open);
    return () => window.removeEventListener('keydown', open);
  }, [output]);
  useEffect(() => {
    setResult(undefined);
    setFailed('');
    setIndex(0);
    if (!query || !search) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      void findMatches(search, query, signal).then(found => {
        if (signal.aborted) return;
        setResult(found);
        if (found.count) found.select(0);
      }).catch(error => { if (!signal.aborted) setFailed(error instanceof GitRequestError ? 'git' : 'search'); });
    }, 120);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      search.highlight();
    };
  }, [search, query]);
  function move(step: number) {
    if (!result?.count) return;
    const next = (index + step + result.count) % result.count;
    setIndex(next);
    result.select(next);
  }
  function close() {
    setQuery(undefined);
    output.current?.focus({ preventScroll: true });
  }
  if (query === undefined) return null;
  return <div className="diff-find find-tools console-tools">
    <label><input autoFocus ref={input} aria-label={t('search')} placeholder={t('search')}
      value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
        if (event.nativeEvent.isComposing || !['Escape', 'Enter'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') close();
        else move(event.shiftKey ? -1 : 1);
      }} />
      {query && failed !== 'git' && <span role="status">{failed ? t('searchFailed') : !result ? t('loading') :
        result.count ? (index + 1) + '/' + result.count : t('noMatches')}</span>}
    </label>
    <IconButton label={t('previousMatch')} disabled={!result?.count} onClick={() => move(-1)}><ChevronUp size={14} /></IconButton>
    <IconButton label={t('nextMatch')} disabled={!result?.count} onClick={() => move(1)}><ChevronDown size={14} /></IconButton>
    <IconButton label={t('close')} onClick={close}><X size={14} /></IconButton>
  </div>;
}
