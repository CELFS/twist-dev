import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Folder, Search, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';
import type { Project } from '@twist/types';
import type { SearchHit } from './search-replace';
import { middleClose } from './file-tabs';
import { ChangeIcon } from './change-icon';
import { useContextMenu, useLocations } from './context-menu';

export const fileKey = (hit: SearchHit) => JSON.stringify([hit.project, hit.path]);
export const hitKey = (hit: SearchHit) => JSON.stringify([hit.project, hit.path, hit.line, hit.column]);

export function groupHits<K>(hits: SearchHit[], key: (hit: SearchHit) => K) {
  const groups = new Map<K, SearchHit[]>();
  for (const hit of hits) {
    const id = key(hit);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(hit);
  }
  return groups;
}

export function summary(hits: SearchHit[]) {
  return { count: hits.length, files: new Set(hits.map(fileKey)).size };
}

function Snippet({ hit }: { hit: SearchHit }) {
  const { snippet, highlight } = hit;
  if (!highlight || snippet === undefined) return <code>{snippet}</code>;
  const [start, end] = highlight;
  return <code className="hit-snippet">
    <span>{snippet.slice(0, start)}</span><mark>{snippet.slice(start, end)}</mark><span>{snippet.slice(end)}</span>
  </code>;
}

type Open = (hit: SearchHit, permanent: boolean) => void;
export function SearchResults({ hits, projects, tree, closed, fold, active, open, disabled, remove }: {
  hits: SearchHit[]; projects: Project[]; tree: boolean; closed: Set<string>; fold: (next: Set<string>) => void;
  active?: SearchHit; open: Open; disabled: boolean; remove?: (key: string) => void;
}) {
  const { t } = useLocale();
  const menu = useContextMenu<SearchHit>('search');
  const locations = useLocations();
  const names = new Map(projects.map(p => [p.id, p.name]));
  function dismiss(id: string, file: boolean) {
    return remove && <IconButton label={t(file ? 'omitSearchFile' : 'omitSearchHit')} disabled={disabled}
      onClick={() => remove(id)}><X size={13} /></IconButton>;
  }
  function row(hit: SearchHit) {
    const name = hit.path.split('/').pop()!;
    const title = [names.get(hit.project), hit.path, hit.line && hit.line + ':' + hit.column].filter(Boolean).join(' · ');
    const id = hitKey(hit);
    return <div className="hit-row" key={id}>
      <button type="button" title={title} data-active={hit === active} disabled={disabled} {...menu.bind(hit)}
        onClick={event => open(hit, event.detail > 1)}>
        {(!tree || !hit.line) && <span className="flex items-center gap-1">
          <ChangeIcon name={name} /><span className="truncate">{name}</span>
          <span className="muted truncate">{!tree && names.get(hit.project) + ' · '}{hit.path}</span>
        </span>}
        {hit.line && <span className="flex items-center gap-2">
          <span className="muted tabular-nums">{hit.line}:{hit.column}</span><Snippet hit={hit} />
        </span>}
      </button>
      {dismiss(id, !hit.line)}
    </div>;
  }
  function group(id: string, items: SearchHit[], label: string, file = false) {
    const collapsed = closed.has(id);
    const name = label.split('/').pop()!;
    return <section key={id} className={file ? 'hit-file' : 'hit-project'}>
      <div className="hit-row">
        <button type="button" title={label} aria-expanded={!collapsed} disabled={disabled}
          {...(file && menu.bind(items[0]!))}
          onClick={() => {
            const next = new Set(closed);
            if (collapsed) next.delete(id); else next.add(id);
            fold(next);
          }}>
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          {file ? <ChangeIcon name={name} /> : <Folder size={13} />}
          <span className="truncate">{file ? name : label}</span>
          {file && <span className="muted truncate">{label.slice(0, -name.length)}</span>}
          <span className="hit-total">{items.length}</span>
        </button>
        {file && dismiss(id, true)}
      </div>
      {!collapsed && (file || !items[0]?.line ? items.map(row) :
        Array.from(groupHits(items, fileKey), ([key, matches]) => group(key, matches, matches[0]!.path, true)))}
    </section>;
  }
  return <>
    {menu.popup(hit => ({
      contextOpenFile: !disabled && (() => open(hit, true)),
      ...locations(hit.project, hit.path, !disabled),
    }))}
    {tree ? Array.from(groupHits(hits, hit => hit.project), ([project, items]) =>
      group(String(project), items, names.get(project)!)) : hits.map(row)}
  </>;
}

export interface ResultSheet { query: string; hits: SearchHit[]; limited: boolean }

export function SearchTab({ sheet, active, show, close, disabled }: {
  sheet: ResultSheet; active: boolean; show: () => void; close: () => void; disabled: boolean;
}) {
  const { t } = useLocale();
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active, sheet]);
  return <div className="record-tab" data-selected={active} {...middleClose(() => { if (!disabled) close(); })}>
    <button type="button" aria-pressed={active} title={sheet.query} ref={ref} disabled={disabled} onClick={show}>
      <Search size={14} /><span className="truncate">{sheet.query}</span>
    </button>
    <IconButton label={t('close') + ' · ' + sheet.query} disabled={disabled} onClick={close}><X size={13} /></IconButton>
  </div>;
}

export function ResultDocument({ sheet, projects, disabled, open }: {
  sheet: ResultSheet; projects: Project[]; disabled: boolean; open: Open;
}) {
  const { t } = useLocale();
  const [closed, fold] = useState(new Set<string>());
  const hits = sheet.hits.filter(hit => projects.some(p => p.id === hit.project));
  return <section className="editor-panel">
    <div className="editor-bar"><Search size={15} /><strong className="truncate">{sheet.query}</strong>
      <span className="muted">{t('searchCount', summary(hits))}</span></div>
    <div className="search-results search-document custom-scrollbar">
      {sheet.limited && <p className="muted">{t('searchLimited')}</p>}
      <SearchResults tree {...{ hits, projects, disabled, open, closed, fold }} />
    </div>
  </section>;
}
