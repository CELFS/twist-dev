import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { FileMatch, FileResults, Project } from '@twist/types';
import { Choice, Loading, Spinner } from '@twist/ui';
import { ChangeIcon } from './change-icon';

type Match = FileMatch & { project: number };
interface Props {
  projects: Project[]; current?: number; disabled: boolean;
  open: (hit: Match, permanent: boolean) => void;
  dismiss?: () => void;
}

const key = (hit: Match) => JSON.stringify([hit.project, hit.path]);
function remembered() {
  try {
    const paths = JSON.parse(localStorage.getItem('twist.searched') ?? '[]');
    if (Array.isArray(paths)) return paths.filter((item): item is string => typeof item === 'string').slice(0, 10);
  } catch {}
  return [];
}

export function FileSearch({ projects, current, disabled, open, dismiss }: Props) {
  const { t } = useLocale();
  const quick = !!dismiss;
  const [mode, setMode] = useState<'names' | 'contents'>('names');
  const [scope, setScope] = useState(current ? 'current' : 'all');
  const [input, setInput] = useState('');
  const [index, select] = useState(0);
  const [recent] = useState(remembered);
  const [result, setResult] = useState<{ id: string; hits: Match[]; limited: boolean; error: boolean; busy: boolean }>();
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<number>(undefined);
  const popover = useRef<HTMLDivElement>(null);
  const hide = useEffectEvent(() => dismiss?.());
  useEffect(() => {
    if (!quick) return;
    function outside(event: Event) {
      const target = event.target;
      if (target instanceof Element && !popover.current?.contains(target) && !target.closest('.quick-open')) hide();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        hide();
        document.querySelector<HTMLButtonElement>('.quick-open')?.focus();
      }
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [quick]);
  const query = input.trim();
  const all = scope === 'all' || !current;
  const ids = projects.filter(p => p.state !== 'missing' && (all || p.id === current)).map(p => p.id);
  const revisions = projects.filter(p => ids.includes(p.id)).map(p => [p.branch, p.commit]);
  const request = JSON.stringify([ids, revisions, query, mode]);
  const data = result?.id === request ? result : undefined;
  const active = !!ids.length && (quick || !!query);
  useEffect(() => {
    if (quick) field.current?.focus();
    return () => window.clearTimeout(timer.current);
  }, [quick]);
  useEffect(() => {
    select(0);
    if (!active) { setResult(undefined); return; }
    const controller = new AbortController();
    const { signal } = controller;
    setResult(undefined);
    const queue = [...ids];
    let remaining = queue.length;
    let limited = false;
    let error = false;
    let hits: Match[] = [];
    async function worker() {
      while (queue.length && !signal.aborted) {
        const project = queue.shift()!;
        try {
          const paths = query ? [] : recent.flatMap(item => {
            try {
              const [id, path] = JSON.parse(item);
              if (id === project && typeof path === 'string') return [path];
            } catch {}
            return [];
          });
          const page = await workspaceRequest<FileResults>(routes.search, project, {
            action: mode, query, recent: JSON.stringify(paths),
          }, signal);
          if (signal.aborted) return;
          hits = [...hits, ...page.matches.map(hit => ({ ...hit, project }))];
          hits.sort((a, b) => b.score - a.score || a.project - b.project || a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0));
          limited ||= page.limited || (!!query && hits.length > 100);
          if (query) hits = hits.slice(0, 100);
          else hits = hits.filter((hit, i) => i < 8 || recent.includes(key(hit)));
        } catch { if (signal.aborted) return; error = true; }
        setResult({ id: request, hits, limited, error, busy: --remaining > 0 });
      }
    }
    const delay = window.setTimeout(() => {
      for (let i = 0; i < Math.min(3, ids.length); i++) void worker();
    }, query ? 180 : 0);
    return () => { window.clearTimeout(delay); controller.abort(); };
  }, [request, active]);
  const hits = data?.hits ?? [];
  const previous = query ? [] : recent.flatMap(k => hits.filter(hit => key(hit) === k));
  const first = query ? hits : hits.slice(0, 8);
  const options = [...first, ...previous];
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  function choose(hit: Match, permanent: boolean, mouse: boolean) {
    if (disabled) return;
    try {
      localStorage.setItem('twist.searched', JSON.stringify([key(hit), ...remembered().filter(k => k !== key(hit))].slice(0, 10)));
    } catch {}
    open(hit, permanent);
    if (!dismiss) return;
    window.clearTimeout(timer.current);
    if (mouse && !permanent) timer.current = window.setTimeout(dismiss, 360);
    else dismiss();
  }
  function rows(items: Match[], offset: number) {
    return items.map((hit, i) => {
      const project = projects.find(p => p.id === hit.project);
      const name = hit.path.split('/').pop()!;
      return <button type="button" key={key(hit) + ':' + hit.line} data-active={index === offset + i}
        disabled={disabled} onClick={e => choose(hit, e.detail > 1, e.detail > 0)} title={[project?.name, hit.path].join(' · ')}>
        <span className="flex min-w-0 items-center gap-1"><ChangeIcon name={name} />
          <span className="match-name truncate">{name}{hit.line && ' · ' + hit.line}</span>
          <span className="muted truncate">{project?.name} · {hit.path}</span>
        </span>
        {hit.snippet && <code className="block truncate">{hit.snippet}</code>}
      </button>;
    });
  }
  const loading = active && (!data || data.busy);
  const content = <div className="file-search" role="search" aria-label={t('quickFiles')}>
    <div className="flex items-center gap-2">
      {quick && loading ? <Spinner size={15} /> : <Search size={15} aria-hidden />}
      <input aria-describedby={quick ? 'quick-help' : undefined} autoFocus={quick} ref={field} value={input} maxLength={200} aria-label={t('search')}
        placeholder={t(mode === 'names' ? 'searchPaths' : 'searchText')} onChange={e => { window.clearTimeout(timer.current); setInput(e.target.value); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !options.length) return;
          if (e.key === 'Enter') { e.preventDefault(); choose(options[index] ?? options[0]!, false, false); }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            select((index + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length);
          }
        }} />
    </div>
    <div className="search-scope" role="group" aria-label={t('searchScope')}>
      <button type="button" aria-pressed={all} onClick={() => setScope('all')}>{t('allProjects')}</button>
      <button type="button" aria-pressed={!all} disabled={!current}
        onClick={() => setScope('current')}>{t('currentProject')}</button>
    </div>
    {!quick && <Choice label={t('searchMode')} value={mode} disabled={false} onChange={setMode}
      choices={[{ value: 'names', label: t('fileNames') }, { value: 'contents', label: t('fileContents') }]} />}
    {!quick && loading && <Loading compact label={t('loading')} />}
    {data?.error && <p role="alert" className="error">{t('searchFailed')}</p>}
    <div className="search-results custom-scrollbar" aria-busy={loading} ref={list}>
      {!query && !!first.length && <h3>{t('recentModified')}</h3>}
      {rows(first, 0)}
      {!!previous.length && <h3>{t('recentSearches')}</h3>}
      {rows(previous, first.length)}
      {query && data && !data.busy && !data.error && !hits.length && <p className="muted">{t('noMatches')}</p>}
      {data?.limited && <p className="muted">{t('searchLimited')}</p>}
    </div>
  </div>;
  return quick ? <div id="quick-files" className="quick-files panel" ref={popover}>
    <span className="sr-only" id="quick-help">{t('quickFilesHint')}</span>{content}
  </div> : content;
}
