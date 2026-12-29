import { Disclosure } from './disclosure';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Archive, ArchiveRestore, CalendarDays, ChevronDown, ClipboardList, Copy, Download, Ellipsis, Images, ListChecks, Search, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { ActionMenu, IconButton, SelectMenu } from '@twist/ui';
import type { Note, NoteIndex, Project } from '@twist/types';
import { request, type Catalog } from './review-archive';
import { Notebook, notes } from './notebook';
import { dateKey, Report } from './report';
import { useRecordDraft } from './record-draft';
import { RecordEditor } from './record-editor';
import { RecordCard } from './record-card';
import { exportRecords, type Picked } from './record-export';
import './records.css';

export function Records({ project, revision, settings, archive, choice, pending }: {
  project: Project; revision: number; settings: number; archive: number;
  choice: { scope?: string; release?: string }; pending: (busy: boolean) => void;
}) {
  const { t } = useLocale();
  const draft = useRecordDraft(project.id, project.path, pending);
  const [tool, show] = useState<'capture' | 'flow' | 'weekly' | number>();
  const [search, filter] = useState('');
  const [archived, setArchived] = useState(false);
  const [sort, order] = useState<'createdAt' | 'updatedAt'>('createdAt');
  const [folded, fold] = useState(new Set<string>());
  const [limit, more] = useState(40);
  const [picking, pick] = useState(false);
  const [chosen, choose] = useState<Picked>(new Map());
  const [message, notify] = useState('');
  const [busy, lock] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const operation = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => operation.current?.abort(), []);
  const list = useQuery<NoteIndex[]>({ queryKey: ['records', project.id, revision], gcTime: 0, retry: false, networkMode: 'always',
    placeholderData: previous => previous,
    queryFn: ({ signal }) => notes<NoteIndex[]>({ action: 'list', project: project.id }, signal) });
  const catalog = useQuery<Catalog>({ queryKey: ['recordCatalog', archive, settings, project.id], enabled: tool !== undefined && tool !== 'weekly',
    gcTime: 0, retry: false, placeholderData: previous => previous, queryFn: ({ signal }) => request<Catalog>({ action: 'list' }, signal) });
  const scopes = ['project:' + project.id];
  if (catalog.data?.appProject === project.id) scopes.push('app');
  const latest = catalog.data?.archives.filter(a => scopes.includes(a.scope))
    .sort((a,b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0]?.version;
  const version = choice.scope && scopes.includes(choice.scope) ? choice.release ?? latest : latest;
  const active = draft.state.note.id;
  const listed = useRef(0);
  useEffect(() => {
    if (!list.data || list.isPlaceholderData) return;
    const latest = list.data?.find(row => row.id === active);
    // The first save may finish before its new row arrives in the list.
    if (latest) listed.current = active;
    if (!draft.busy && active && (latest ? latest.revision > draft.state.note.revision : listed.current === active))
      draft.store.reset();
  }, [list.data, list.isPlaceholderData, active, draft.busy, draft.state.note.revision, draft.store]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (list.data ?? []).filter(row => ['work', 'todo', 'private'].includes(row.kind) && !!row.archived === archived &&
      row.id !== active && [row.title, row.day, row.version, row.words, row.check, t(row.kind)].join(' ').toLowerCase().includes(term))
      .sort((a,b) => (b[sort] ?? 0) - (a[sort] ?? 0) || b.id - a.id);
  }, [list.data, archived, sort, search, active, t]);
  const groups = new Map<string, NoteIndex[]>();
  for (const row of rows.slice(0, limit)) {
    const stamp = row[sort];
    const key = stamp ? dateKey(new Date(stamp)) : t('recordUnknown');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const disabled = busy || draft.busy || list.isPlaceholderData;
  function selection(enabled: boolean) {
    if (enabled) draft.store.reset();
    pick(enabled);
    choose(new Map());
    notify('');
  }
  async function run(action: (signal: AbortSignal) => Promise<string>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    lock(true);
    notify('');
    try {
      notify(await action(AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])));
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      notify(reason === 'recordSize' ? reason : reason === 'reviewChanged' || reason === 'recordConflict' ? 'recordStale' : 'noteError');
      if (!controller.signal.aborted) void list.refetch();
    } finally { operation.current = null; lock(false); }
  }
  function modify(row: NoteIndex, action: 'archive' | 'delete' | 'edit' | number) {
    void run(async signal => {
      const identity = { project: project.id, id: row.id };
      if (action === 'delete') {
        await notes({ action, ...identity, revision: row.revision }, signal);
        return '';
      }
      if (action === 'archive') {
        await notes({ action, ...identity, revision: row.revision, archived: !archived }, signal);
        return '';
      }
      const note = await notes<Note>({ action: 'read', ...identity }, signal);
      signal.throwIfAborted();
      if (note.revision !== row.revision || note.project !== project.id || note.id !== row.id) throw new Error('reviewChanged');
      if (action === 'edit') {
        if (!note.blocks.length) note.blocks.push({ kind: 'text', value: '' });
        draft.store.reset(note);
        requestAnimationFrame(() => {
          const editor = root.current?.querySelector('textarea');
          editor?.focus();
          editor?.scrollIntoView({ block: 'nearest' });
        });
      } else {
        if (action === -1) note.done = !note.done;
        else {
          const block = note.blocks[action]!;
          block.kind = block.kind === 'checked' ? 'task' : 'checked';
        }
        await notes({ action: 'save', note }, signal);
      }
      return '';
    });
  }
  return <div className="records review-panel" ref={root}>
    {!picking && <RecordEditor draft={draft} disabled={busy} />}
    <div className="record-bar">
      <label className="record-search"><Search size={14} />
        <input type="search" aria-label={t('search')} placeholder={t('search')} value={search} disabled={busy}
          onChange={e => { filter(e.target.value); more(40); fold(new Set()); choose(new Map()); notify(''); }} /></label>
      <SelectMenu label={t('recordSort')} value={sort} options={[
        { value: 'createdAt', label: t('recordCreated') }, { value: 'updatedAt', label: t('recordUpdated') },
      ]} onChange={value => { order(value as typeof sort); fold(new Set()); }} />
      {!picking && <ActionMenu trigger={<IconButton label={t('recordActions')} disabled={disabled}><Ellipsis size={17} /></IconButton>}
        items={[
          { label: t('recordSelect'), icon: <ListChecks size={15} />, run: () => selection(true) },
          { label: t(archived ? 'recordActive' : 'recordArchived'), icon: archived ? <ArchiveRestore size={15} /> : <Archive size={15} />,
            run: () => { setArchived(!archived); filter(''); more(40); fold(new Set()); } },
          { label: t('weekly'), icon: <CalendarDays size={15} />, run: () => show('weekly') },
          { label: t('noteCapture'), icon: <Images size={15} />, run: () => show('capture') },
          { label: t('flows'), icon: <ClipboardList size={15} />, run: () => show('flow') },
        ]} />}
    </div>
    {archived && <button className="record-link" disabled={busy} onClick={() => { selection(false); setArchived(false); }}>
      <Archive size={14} />{t('recordArchived')} · {t('recordActive')}</button>}
    {picking && <>
      <div className="record-bar">
        <span>{t('recordSelect')} · {chosen.size}</span>
        <IconButton label={t('noteCopySelected')} disabled={!chosen.size || busy}
          onClick={() => run(signal => exportRecords(project.id, chosen, t('records'), false, signal))}><Copy size={15} /></IconButton>
        <IconButton label={t('reportExport')} disabled={!chosen.size || busy}
          onClick={() => run(signal => exportRecords(project.id, chosen, t('records'), true, signal))}><Download size={15} /></IconButton>
        <IconButton label={t('cancel')} disabled={busy} onClick={() => selection(false)}><X size={15} /></IconButton>
      </div>
      <p className="muted">{t('recordPrivacy')}</p>
    </>}
    {message && <p role="status">{t(message)}</p>}
    {list.isError && <button className="action" onClick={() => void list.refetch()}>{t('recordRetry')}</button>}
    <div className="record-list custom-scrollbar">
      {[...groups].map(([day, entries]) => <section key={day}>
        <button className="record-day" aria-expanded={!folded.has(day)}
          onClick={() => { const next = new Set(folded); if (next.has(day)) next.delete(day); else next.add(day); fold(next); }}>
          <ChevronDown size={13} />{day}</button>
        <Disclosure open={!folded.has(day)}>{entries.map(row =>
          <RecordCard key={row.id} row={row} disabled={disabled} picking={picking} chosen={chosen}
            select={next => { choose(next); notify(''); }} details={() => show(row.id)}
            archive={() => modify(row, 'archive')} remove={() => modify(row, 'delete')}
            toggle={i => modify(row, i)} edit={() => modify(row, 'edit')} />)}</Disclosure>
      </section>)}
      {rows.length > limit && <button className="action" onClick={() => more(limit + 40)}>{t('recordMore')}</button>}
      {!rows.length && !list.isFetching && <p className="muted">{t('recordNone')}</p>}
    </div>
    {tool === 'weekly' ? <Report close={() => show(undefined)} /> :
      tool !== undefined && (catalog.isError ? <button className="action" onClick={() => show(undefined)}>{t('noteError')}</button> :
        catalog.data && <Notebook archive={archive} flow={tool === 'flow'} daily={typeof tool === 'number'} initial={typeof tool === 'number' ? tool : 0}
          project={project} version={version ?? ''} scopes={scopes} close={() => show(undefined)} />)}
  </div>;
}
