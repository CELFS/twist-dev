import { useEffect, useLayoutEffect, useEffectEvent, useRef, useState } from 'react';
import { FileSearch as OpenResults, FolderTree, List, ListCollapse, ListRestart, RefreshCw, Search, X } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { FileMatch, FileResults, Project, ProjectView } from '@twist/types';
import { Choice, IconButton, Loading, Spinner } from '@twist/ui';
import { type FileTab } from './file-tabs';
import { defaults, MatchFlags, SearchTools, ToggleReplace } from './search-tools';
import { ReplacePreview, type Replacement } from './search-replace';
import { useContextMenu, useLocations } from './context-menu';
import { fileKey, groupHits, hitKey, SearchResults, summary, type ResultSheet } from './search-results';
import { ChangeIcon } from './change-icon';

type Match = FileMatch & { project: number };
interface Props {
  memory?: Pick<ProjectView, 'search'>;
  projects: Project[]; current?: number; disabled: boolean;
  open: (hit: Match, permanent: boolean) => void;
  tabs: FileTab[];
  busy: (active: boolean, changes?: Replacement[]) => void;
  sheet: (result: ResultSheet) => void;
  dismiss?: () => void;
}

function remembered() {
  try {
    const paths = JSON.parse(localStorage.getItem('twist.searched') ?? '[]');
    if (Array.isArray(paths)) return paths.filter((item): item is string => typeof item === 'string').slice(0, 10);
  } catch {}
  return [];
}

const revisions = new WeakMap<object, number>();
let sequence = 0;
function revision(draft?: object) {
  if (!draft) return;
  if (!revisions.has(draft)) revisions.set(draft, ++sequence);
  return revisions.get(draft);
}

export function FileSearch({ memory, projects, current, disabled, open, sheet, dismiss, tabs, busy }: Props) {
  const { t } = useLocale();
  const quick = !!dismiss;
  const menu = useContextMenu<Match>('search');
  const locations = useLocations();
  const saved = memory?.search;
  const [mode, setMode] = useState<'names' | 'contents'>(saved?.mode ?? 'names');
  const [scope, setScope] = useState(saved?.scope ?? (current ? 'current' : 'all'));
  const [settings, change] = useState(saved?.settings ?? defaults);
  const [expanded, expand] = useState(saved?.expanded ?? false);
  const [filter, setFilter] = useState(saved?.filter ?? '');
  const [tree, setTree] = useState(true);
  const [closed, fold] = useState(new Set<string>());
  const [omitted, omit] = useState(new Set<string>());
  const loadMore = useRef<() => void>(undefined);
  const [preview, show] = useState<{ request: string; hits: Match[] }>();
  const [retry, refresh] = useState(0);
  const [input, setInput] = useState(saved?.input ?? '');
  const [selected, select] = useState(saved?.selected ?? 0);
  const [recent] = useState(remembered);
  const [result, setResult] = useState<{ id: string; hits: Match[]; limited: boolean; more: boolean; error: string; busy: boolean }>();
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<number>(undefined);
  const popover = useRef<HTMLDivElement>(null);
  const hide = useEffectEvent(() => dismiss?.());
  useEffect(() => {
    if (!quick) return;
    function outside(event: Event) {
      const target = event.target;
      if (target instanceof Element && !popover.current?.contains(target) && !target.closest('.quick-open, [role="menu"]')) hide();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && !document.querySelector('[role="menu"]')) {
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
  const contents = mode === 'contents';
  const query = contents ? input : input.trim();
  const all = scope === 'all' || !current;
  const ids = projects.filter(p => p.state !== 'missing' && (all || p.id === current)).map(p => p.id);
  const roots = projects.filter(p => ids.includes(p.id)).map(p => [p.branch, p.commit, p.version]);
  const opened = settings.opened ? tabs.filter(tab => !tab.closed && ids.includes(tab.project) && tab.path !== '.env.local') : [];
  const request = JSON.stringify([ids, roots, query, mode, settings, retry, opened.map(tab =>
    [tab.project, tab.path, contents && revision(tab.draft.current)])]);
  const matchSet = JSON.stringify([ids, roots, query, mode, { ...settings, replacement: undefined }, retry]);
  useLayoutEffect(() => {
    fold(new Set());
    omit(new Set());
  }, [matchSet]);
  const returning = useRef(saved && { request, top: saved.top });
  useLayoutEffect(() => {
    if (!memory) return;
    memory.search = { mode, scope, input, settings, expanded, filter, selected, top: memory.search?.top ?? 0 };
  }, [memory, mode, scope, input, settings, expanded, filter, selected]);
  const latest = useRef({ request, disabled });
  useLayoutEffect(() => {
    latest.current = { request, disabled };
    return () => { latest.current.disabled = true; };
  }, [request, disabled]);
  const valid = () => !disabled && !latest.current.disabled && latest.current.request === request;
  const data = result?.id === request ? result : undefined;
  const active = !!ids.length && (quick || !!query);
  useEffect(() => {
    if (quick) field.current?.focus();
    return () => window.clearTimeout(timer.current);
  }, [quick]);
  useEffect(() => {
    if (returning.current?.request !== request) {
      returning.current = undefined;
      select(0);
    }
    show(undefined);
    loadMore.current = undefined;
    if (!active) { setResult(undefined); return; }
    const controller = new AbortController();
    const { signal } = controller;
    setResult(undefined);
    const queue = [...ids];
    const cursors = new Map<number, FileResults['next']>();
    let visible = 100;
    let remaining = queue.length;
    let limited = false;
    let error = '';
    let hits: Match[] = [];
    function publish() {
      const more = !!query && (hits.length > visible || cursors.size > 0);
      setResult({ id: request, hits: query ? hits.slice(0, visible) : hits, limited, error, busy: remaining > 0, more: !quick && more });
    }
    function start() {
      for (let i = 0; i < Math.min(3, remaining); i++) void worker();
    }
    loadMore.current = () => {
      if (remaining || signal.aborted || !valid()) return;
      if (hits.length > visible) visible += 100;
      else {
        queue.push(...cursors.keys());
        remaining = queue.length;
        visible = Math.max(visible, hits.length + 100);
        start();
      }
      publish();
    };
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
            ...(!quick && { options: JSON.stringify({
              ...settings, cursor: cursors.get(project), replacement: contents ? settings.replacement : undefined,
              directory: settings.directory.trim().replace(/([^/])\/+$/, '$1'),
              tabs: opened.filter(tab => tab.project === project).map(tab => {
                const draft = contents && tab.draft.current;
                return { path: tab.path, draft: draft ? { text: draft.text, version: draft.base.version } : undefined };
              }),
            }) }),
          }, signal);
          if (signal.aborted || latest.current.request !== request) return;
          hits = [...hits, ...page.matches.map(hit => ({ ...hit, project }))];
          hits.sort((a, b) => b.score - a.score || a.project - b.project || a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0));
          if (page.next) cursors.set(project, page.next); else cursors.delete(project);
          limited ||= page.limited || (quick && (!!page.next || hits.length > visible));
          if (!query) hits = hits.filter((hit, i) => i < 8 || recent.includes(fileKey(hit)));
        } catch (err) {
          if (signal.aborted) return;
          error = (err as Error).message;
          if (['invalidPattern', 'searchTimeout', 'searchScopeError'].includes(error)) {
            setResult({ id: request, hits: [], limited, more: false, error, busy: false });
            controller.abort();
            return;
          }
        }
        remaining--;
        publish();
      }
    }
    const delay = window.setTimeout(start, query ? 180 : 0);
    return () => { window.clearTimeout(delay); controller.abort(); };
  }, [request, active]);
  const needle = filter.toLowerCase();
  const filtered = (data?.hits ?? []).filter(hit => !omitted.has(fileKey(hit)) && !omitted.has(hitKey(hit)) && (!needle ||
    [hit.path, hit.snippet, projects.find(p => p.id === hit.project)?.name].some(value => value?.toLowerCase().includes(needle))));
  const hits = tree && !quick ? [...groupHits(filtered, hit => hit.project).values()].flat() : filtered;
  const previous = query ? [] : recent.flatMap(k => hits.filter(hit => fileKey(hit) === k));
  const first = query ? hits : hits.slice(0, 8);
  const options = [...first, ...previous];
  const index = selected < options.length ? selected : 0;
  function step(delta: number) {
    if (!options.length || disabled) return;
    const next = (index + delta + options.length) % options.length;
    select(next);
    if (!quick) {
      const hit = options[next]!;
      fold(old => {
        const keys = new Set(old);
        keys.delete(String(hit.project)); keys.delete(fileKey(hit));
        return keys;
      });
      choose(hit, false, false);
    }
  }
  useEffect(() => {
    if (returning.current) return;
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  useEffect(() => {
    if (!returning.current || !list.current || !data || data.busy) return;
    list.current.scrollTop = returning.current.top;
    returning.current = undefined;
  }, [data]);
  function choose(hit: Match, permanent: boolean, mouse: boolean) {
    if (disabled) return;
    try {
      localStorage.setItem('twist.searched', JSON.stringify([fileKey(hit), ...remembered().filter(k => k !== fileKey(hit))].slice(0, 10)));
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
      return <button type="button" {...menu.bind(hit)} key={fileKey(hit) + ':' + hit.line + ':' + hit.column} data-active={index === offset + i}
        disabled={disabled} onClick={e => { select(offset + i); choose(hit, e.detail > 1, e.detail > 0); }}
        title={[project?.name, hit.path, hit.line && hit.line + ':' + hit.column].filter(Boolean).join(' · ')}>
        <span className="flex min-w-0 items-center gap-1"><ChangeIcon name={name} />
          <span className="match-name truncate">{name}{hit.line && ' · ' + hit.line + ':' + hit.column}</span>
          {!!hit.occurrences && <span className="shrink-0" title={t('fileOccurrences')}>{hit.occurrences}</span>}
          <span className="muted truncate">{project?.name} · {hit.path}</span>
        </span>
        {hit.snippet && <code className="block truncate">{hit.snippet}</code>}
      </button>;
    });
  }
  const loading = active && (!data || data.busy);
  const groups = new Set(hits.flatMap(hit => contents ? [String(hit.project), fileKey(hit)] : [String(hit.project)]));
  const collapsed = groups.size > 0 && [...groups].every(key => closed.has(key));
  const content = <div className="file-search custom-scrollbar" role="search" aria-label={t('quickFiles')}>
    <div className={contents ? 'search-query search-flags' : 'flex items-center gap-1'}>
      {contents && <ToggleReplace settings={settings} change={change} />}
      {!contents && (quick && loading ? <Spinner size={15} /> : <Search size={15} aria-hidden />)}
      <input aria-describedby={quick ? 'quick-help' : undefined} autoFocus={quick} ref={field} value={input} maxLength={200} aria-label={t('search')}
        placeholder={t(mode === 'names' ? 'searchPaths' : 'searchText')} onChange={e => { window.clearTimeout(timer.current); setInput(e.target.value); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !options.length || loading) return;
          if (e.key === 'Enter') { e.preventDefault(); choose(options[index] ?? options[0]!, false, false); }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            step(e.key === 'ArrowUp' ? -1 : 1);
          }
        }} />
      {contents && <MatchFlags settings={settings} change={change} />}
    </div>
    <div className={quick ? 'contents' : 'search-modes'}>
    <div className="search-scope" role="group" aria-label={t('searchScope')}>
      <button type="button" aria-pressed={all} onClick={() => setScope('all')}>{t('allProjects')}</button>
      <button type="button" aria-pressed={!all} disabled={!current}
        onClick={() => setScope('current')}>{t('currentProject')}</button>
    </div>
    {!quick && <Choice label={t('searchMode')} value={mode} disabled={false} onChange={setMode}
      choices={[{ value: 'names', label: t('fileNames') }, { value: 'contents', label: t('fileContents') }]} />}
    </div>
    {!quick && <SearchTools {...{ settings, change, contents, expanded, expand, filter, step, index }}
      setFilter={value => { select(0); setFilter(value); }} count={hits.length} disabled={disabled || loading || !!data?.error}
      limited={!!data?.limited || !!data?.more} preview={all => show({ request, hits: all ? hits : [hits[index]!] })}>
      <IconButton label={t('refresh')} disabled={!active || disabled} onClick={() => refresh(n => n + 1)}><RefreshCw size={14} /></IconButton>
      <IconButton label={t('clearSearch')} disabled={!input} onClick={() => { setInput(''); field.current?.focus(); }}><X size={15} /></IconButton>
      <IconButton label={t('searchEditor')} disabled={disabled || loading || !hits.length || !!data?.error}
        onClick={() => sheet({ query, hits: hits.map(({ edit, ...hit }) => hit), limited: !!data?.limited || !!data?.more })}>
        <OpenResults size={15} />
      </IconButton>
      <IconButton label={t(tree ? 'searchList' : 'searchTree')} onClick={() => setTree(!tree)}>
        {tree ? <List size={15} /> : <FolderTree size={15} />}
      </IconButton>
      {tree && <IconButton label={t(collapsed ? 'expandResults' : 'collapseResults')} disabled={!groups.size}
        onClick={() => fold(collapsed ? new Set() : groups)}>
        {collapsed ? <ListRestart size={15} /> : <ListCollapse size={15} />}
      </IconButton>}
    </SearchTools>}
    {!quick && !!hits.length && <span className="search-count muted" role="status">
      {t(data?.more || data?.limited || loading ? 'searchPartial' : 'searchCount', summary(hits))}
    </span>}
    {preview && preview.request === request && <ReplacePreview hits={preview.hits} {...{ tabs, projects, busy, valid }}
      close={changed => { show(undefined); if (changed) refresh(n => n + 1); }} />}
    {!quick && loading && <Loading compact label={t('loading')} />}
    {data?.error && <p role="alert" className="error">{t(data.error)}</p>}
    {menu.popup(hit => ({
      contextOpenFile: !disabled && (() => choose(hit, true, false)),
      ...locations(hit.project, hit.path, !disabled),
    }))}
    <div className="search-results custom-scrollbar" aria-busy={loading} ref={list}
      onScroll={e => { if (memory?.search && !returning.current) memory.search.top = Math.max(0, e.currentTarget.scrollTop); }}>
      {!query && !!first.length && <h3>{t('recentModified')}</h3>}
      {quick ? rows(first, 0) : <SearchResults {...{ hits, projects, tree, closed, fold, disabled }} active={hits[index]}
        open={(hit, permanent) => { select(hits.indexOf(hit)); choose(hit, permanent, true); }}
        remove={id => { omit(old => new Set(old).add(id)); select(0); }} />}
      {!!previous.length && <h3>{t('recentSearches')}</h3>}
      {rows(previous, first.length)}
      {query && data && !data.busy && !data.error && !hits.length && <p className="muted">{t('noMatches')}</p>}
      {data?.more && <button type="button" className="action search-more" disabled={disabled || loading || !!data.error}
        onClick={() => loadMore.current?.()}>{t('searchMore')}</button>}
      {data?.limited && <p className="muted">{t('searchLimited')}</p>}
    </div>
  </div>;
  return quick ? <div id="quick-files" className="quick-files panel" ref={popover}>
    <span className="sr-only" id="quick-help">{t('quickFilesHint')}</span>{content}
  </div> : content;
}
