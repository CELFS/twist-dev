import { RecordDocument, type useRecordTabs } from './record-tabs';
import { Disclosure } from './disclosure';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Archive, ArchiveRestore, ArrowDownWideNarrow, ArrowUpNarrowWide, CalendarDays, ChevronDown, ClipboardList, Copy, Download, Ellipsis, Images, ListChecks, Search, X } from 'lucide-react';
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

export function Records({ project, projects, list, all, scope, open, settings, archive, choice }: {
  project?: Project; projects: Project[]; settings: number; archive: number;
  all: boolean; scope: (value: boolean) => void; list: ReturnType<typeof useRecordTabs>; open: (row: NoteIndex) => void;
  choice: { scope?: string; release?: string };
}) {
  const { t } = useLocale();
  const draft = useRecordDraft(project?.id ?? 0, project?.path ?? '');
  const [inline, edit] = useState<NoteIndex>();
  const [newest, reverse] = useState(true);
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
  const operation = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => operation.current?.abort(), []);
  const target = typeof tool === 'number' ? projects.find(p => p.id === list.data?.find(row => row.id === tool)?.project) : project;
  const catalog = useQuery<Catalog>({ queryKey: ['recordCatalog', archive, settings, target?.id], enabled: tool !== undefined && tool !== 'weekly',
    gcTime: 0, retry: false, placeholderData: previous => previous, queryFn: ({ signal }) => request<Catalog>({ action: 'list' }, signal) });
  const scopes = ['project:' + target?.id];
  if (target && catalog.data?.appProject === target.id) scopes.push('app');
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
  const stamp = (row: NoteIndex) => (row.id === inline?.id ? inline : row)[sort];
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (list.data ?? []).filter(row => ['work', 'todo', 'private'].includes(row.kind) && !!row.archived === archived &&
      row.id !== active && (row.id === inline?.id || [all ? projects.find(p => p.id === row.project)?.name : '', row.title, row.day, row.version, row.words, row.check, t(row.kind)].join(' ').toLowerCase().includes(term)))
      .sort((a,b) => (newest ? 1 : -1) * ((stamp(b) ?? 0) - (stamp(a) ?? 0) || b.id - a.id));
  }, [list.data, archived, sort, search, active, t, projects, all, newest, inline]);
  const groups = new Map<string, NoteIndex[]>();
  for (const row of rows.slice(0, limit)) {
    const time = stamp(row);
    const key = time ? dateKey(new Date(time)) : t('recordUnknown');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const disabled = busy || draft.busy || list.isPlaceholderData;
  function selection(enabled: boolean) {
    if (enabled) edit(undefined);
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
  function modify(row: NoteIndex, action: 'archive' | 'delete' | number) {
    void run(async signal => {
      const identity = { project: row.project, id: row.id };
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
      if (note.revision !== row.revision || note.project !== row.project || note.id !== row.id) throw new Error('reviewChanged');
      if (action === -1) note.done = !note.done;
      else {
        const block = note.blocks[action]!;
        block.kind = block.kind === 'checked' ? 'task' : 'checked';
      }
      await notes({ action: 'save', note }, signal);
      return '';
    });
  }
  return <div className="records review-panel">
    <div className="record-scope">
      <div>{[false, true].map(value => <button type="button" key={String(value)} aria-pressed={all === value} disabled={busy}
        onClick={() => { if (value !== all) { selection(false); edit(undefined); filter(''); more(40); fold(new Set()); scope(value); } }}>
        {t(value ? 'allProjects' : 'currentProject')}</button>)}</div>
      <small className="truncate muted">{all ? t('recordProjects', { count: projects.length }) : project?.name}</small>
    </div>
    <div className="record-bar">
      <label className="record-search"><Search size={14} />
        <input type="search" aria-label={t('search')} placeholder={t('recordSearch')} value={search} disabled={busy}
          onChange={e => { edit(undefined); filter(e.target.value); more(40); fold(new Set()); choose(new Map()); notify(''); }} /></label>
      <IconButton label={t(newest ? 'recordOldest' : 'recordNewest')} onClick={() => reverse(!newest)}>
        {newest ? <ArrowDownWideNarrow size={15} /> : <ArrowUpNarrowWide size={15} />}
      </IconButton>
      <SelectMenu label={t('recordSort')} value={sort} options={[
        { value: 'createdAt', label: t('recordCreated') }, { value: 'updatedAt', label: t('recordUpdated') },
      ]} onChange={value => { order(value as typeof sort); fold(new Set()); }} />
      {!picking && <ActionMenu trigger={<IconButton label={t('recordActions')} disabled={disabled}><Ellipsis size={17} /></IconButton>}
        items={[
          { label: t('recordSelect'), icon: <ListChecks size={15} />, run: () => selection(true) },
          { label: t(archived ? 'recordActive' : 'recordArchived'), icon: archived ? <ArchiveRestore size={15} /> : <Archive size={15} />,
            run: () => { setArchived(!archived); filter(''); more(40); fold(new Set()); } },
          { label: t('weekly'), icon: <CalendarDays size={15} />, run: () => show('weekly') },
          ...(project ? [{ label: t('noteCapture'), icon: <Images size={15} />, run: () => show('capture') },
          { label: t('flows'), icon: <ClipboardList size={15} />, run: () => show('flow') }] : []),
        ]} />}
    </div>
    {archived && <button className="record-link" disabled={busy} onClick={() => { selection(false); setArchived(false); }}>
      <Archive size={14} />{t('recordArchived')} · {t('recordActive')}</button>}
    {picking && <>
      <div className="record-bar">
        <span>{t('recordSelect')} · {chosen.size}</span>
        <IconButton label={t('noteCopySelected')} disabled={!chosen.size || busy}
          onClick={() => run(signal => exportRecords(chosen, t('records'), false, signal))}><Copy size={15} /></IconButton>
        <IconButton label={t('reportExport')} disabled={!chosen.size || busy}
          onClick={() => run(signal => exportRecords(chosen, t('records'), true, signal))}><Download size={15} /></IconButton>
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
          <ChevronDown size={13} />{day}<span className="change-group-count">{entries.length}</span></button>
        <Disclosure open={!folded.has(day)}>{entries.map(row => {
          const owner = projects.find(p => p.id === row.project);
          if (!owner) return null;
          if (inline?.id === row.id && !picking && !row.archived) return <RecordDocument key={row.id} row={row} owner={owner} close={() => edit(undefined)} />;
          return <RecordCard key={row.id} row={row} owner={all ? owner.name : undefined} active={row.id === list.entry?.id} open={() => open(row)} disabled={disabled} picking={picking} chosen={chosen}
            select={next => { choose(next); notify(''); }} details={() => show(row.id)}
            archive={() => modify(row, 'archive')} remove={() => modify(row, 'delete')}
            toggle={i => modify(row, i)} edit={() => edit(row)} />;
        })}</Disclosure>
      </section>)}
      {rows.length > limit && <button className="action" onClick={() => more(limit + 40)}>{t('recordMore')}</button>}
      {!rows.length && !list.isFetching && <p className="muted">{t(!all && !project ? 'recordProject' : 'recordNone')}</p>}
    </div>
    {!picking && project && <RecordEditor draft={draft} disabled={busy} project={project.name} />}
    {tool === 'weekly' ? <Report close={() => show(undefined)} /> :
      tool !== undefined && (catalog.isError ? <button className="action" onClick={() => show(undefined)}>{t('noteError')}</button> :
        catalog.data && target && <Notebook archive={archive} flow={tool === 'flow'} daily={typeof tool === 'number'} initial={typeof tool === 'number' ? tool : 0}
          project={target} version={version ?? ''} scopes={scopes} close={() => show(undefined)} />)}
  </div>;
}
