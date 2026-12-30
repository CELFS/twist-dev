import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, NotebookPen, PanelBottom, X } from 'lucide-react';
import { IconButton, Loading } from '@twist/ui';
import { useLocale } from '@twist/i18n';
import type { Note, NoteIndex, Project } from '@twist/types';
import { notes } from './notebook';
import { useRecordDraft } from './record-draft';
import { RecordEditor } from './record-editor';
import { middleClose } from './file-tabs';
import './records.css';

export function RecordDocument({ row, owner, close, center, back, bottom }: {
  row: NoteIndex; owner: Project; close: () => void; center?: boolean; back?: () => void; bottom?: () => void;
}) {
  const { t } = useLocale();
  const result = useQuery<Note>({
    queryKey: ['record', row.project, row.id, row.revision, true], retry: false, gcTime: 0, networkMode: 'always',
    placeholderData: last => last?.id === row.id && last.project === row.project ? last : undefined,
    queryFn: ({ signal }) => notes<Note>({ action: 'read', project: row.project, id: row.id }, signal),
  });
  return <section className={center ? 'record-document' : 'record-inline'}>
    {center && <div className="editor-bar">
      <IconButton label={t('projectList')} onClick={back}><ArrowLeft size={15} /></IconButton>
      <NotebookPen size={15} /><span className="flex-1 truncate">{t('records')} / {owner.name} / {row.day}</span>
      {bottom && <IconButton label={t('terminal')} onClick={bottom}><PanelBottom size={15} /></IconButton>}
      <IconButton label={t('close')} onClick={close}><X size={15} /></IconButton>
    </div>}
    {result.data ? <Existing note={result.data} owner={owner} close={close} center={center} /> :
      result.isError ? <button className="action" onClick={() => void result.refetch()}>{t('recordRetry')}</button> :
        <Loading compact label={t('loading')} />}
  </section>;
}

function Existing({ note, owner, close, center }: {
  note: Note; owner: Project; close: () => void; center?: boolean;
}) {
  const draft = useRecordDraft(owner.id, owner.path, note);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!draft.busy && draft.state.note.id && draft.state.note.id !== note.id) {
      draft.store.reset(note);
      close();
    }
  }, [draft.busy, draft.state.note.id, draft.store, note, close]);
  useEffect(() => { root.current?.querySelector('textarea')?.focus({ preventScroll: true }); }, []);
  return <div ref={root} className="record-writing">
    <RecordEditor draft={draft} disabled={false} project={owner.name} center={center}
      finish={center ? undefined : close} discard={close} />
  </div>;
}

export function useRecordTabs(projects: Project[], revision: number, current: Project | undefined, all: boolean, visible: boolean, display: (show: () => void) => void) {
  const { t } = useLocale();
  const [opened, setOpened] = useState<NoteIndex[]>([]);
  const [active, select] = useState<number>();
  const scope = (all ? projects : current ? [current] : []).map(p => p.id);
  const ids = [...new Set([...scope, ...opened.filter(row => projects.some(p => p.id === row.project)).map(row => row.project)])].sort((a, b) => a - b);
  const full = visible || !!opened.length;
  const list = useQuery({
    queryKey: ['daily', ids, revision, full], gcTime: 0, retry: false, networkMode: 'always', enabled: !!ids.length,
    placeholderData: (previous, query) => query?.queryKey[3] === full &&
      JSON.stringify(query.queryKey[1]) === JSON.stringify(ids) ? previous : undefined,
    queryFn: ({ signal }) => notes<NoteIndex[] | number>({ action: 'daily', projects: ids, count: !full }, signal),
  });
  const data = Array.isArray(list.data) ? list.data : undefined;
  const rows = data?.filter(row => scope.includes(row.project));
  const count = rows ? rows.filter(row => !row.archived).length : typeof list.data === 'number' ? list.data : undefined;
  const tabs = opened.filter(row => projects.some(p => p.id === row.project));
  const selected = tabs.find(row => row.id === active);
  const owner = projects.find(p => p.id === selected?.project);
  const entry = selected && (data?.find(row => row.id === active) ?? selected);
  const back = () => select(undefined);
  function open(row: NoteIndex) {
    display(() => {
      setOpened(old => old.some(item => item.id === row.id) ? old.map(item => item.id === row.id ? row : item) : [...old, row]);
      select(row.id);
    });
  }
  function close(id: number) {
    setOpened(old => old.filter(item => item.id !== id));
    select(old => old === id ? undefined : old);
  }
  useEffect(() => {
    if (!data || list.isPlaceholderData || !opened.length) return;
    const next = opened.flatMap(row => {
      if (!ids.includes(row.project)) return [row];
      const match = data.find(item => item.id === row.id && !item.archived);
      return match ? [match] : [];
    });
    if (next.length !== opened.length || next.some((row, i) => row.revision !== opened[i]?.revision)) setOpened(next);
  }, [data, list.isPlaceholderData, opened]);
  const focused = useRef<HTMLButtonElement>(null);
  useEffect(() => { focused.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  const strip = tabs.map(row => {
    const title = row.title || row.words?.trim().slice(0, 80).split('\n')[0] || row.day;
    const name = projects.find(p => p.id === row.project)?.name;
    return <div key={row.id} data-selected={row.id === active} className="record-tab" {...middleClose(() => close(row.id))}>
      <button type="button" title={name + ' / ' + title} aria-pressed={row.id === active} onClick={() => open(row)}
        ref={row.id === active ? focused : undefined}>
        <NotebookPen size={14} /><span className="truncate">{title}</span>
      </button>
      <IconButton label={t('close') + ' · ' + title} onClick={() => close(row.id)}><X size={13} /></IconButton>
    </div>;
  });
  return { count, data: rows, isError: list.isError, isPlaceholderData: list.isPlaceholderData, isFetching: list.isFetching, refetch: list.refetch, open, back, owner, entry, strip,
    close: () => { if (selected) close(selected.id); } };
}
