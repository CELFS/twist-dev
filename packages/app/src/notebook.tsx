import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Note, NoteIndex, Project, ReviewArchive } from '@twist/types';
import { Loading, Modal, SelectMenu } from '@twist/ui';
import { request } from './review-archive';
import { useReviewDraft } from './review-draft';
import { dateKey } from './report';
import { Workflow, startRun } from './workflow';
import { NoteBlocks } from './note-blocks';

export async function notes<T>(body: object, signal?: AbortSignal): Promise<T> {
  const result = await fetch(routes.notebook, { method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1' },
    signal: signal ?? AbortSignal.timeout(20000), body: JSON.stringify(body) });
  if (!result.ok) throw new Error(result.status === 409 ? 'reviewChanged' : 'noteError');
  return result.json();
}

export function Notebook({ archive, flow, daily, project, version, scopes, close, linked, initial = 0 }: {
  archive: number; initial?: number; linked?: { check: string; title: string; sources?: string[] };
  flow: boolean; daily: boolean; project: Project; version: string; scopes: string[]; close: () => void;
}) {
  const { t } = useLocale();
  const [id, select] = useState(initial);
  const [draft, edit] = useState<Note>();
  const [filter, search] = useState('');
  const [loading, load] = useState(false);
  const list = useQuery({ queryKey: ['notes', project.id], gcTime: 0,
    queryFn: ({ signal }) => notes<NoteIndex[]>({ action: 'list', project: project.id }, signal) });
  const current = useQuery({ queryKey: ['note', project.id, id], enabled: !!id, gcTime: 0,
    queryFn: ({ signal }) => notes<Note>({ action: 'read', project: project.id, id }, signal) });
  const blank: Note = { id: 0, revision: 0, project: project.id, steps: [], original: '', template: 0, kind: flow ? 'template' : daily ? 'work' : 'capture', day: dateKey(new Date()), done: false, version, title: linked?.title.slice(0, 256) ?? '', check: linked?.check ?? '', blocks: [] };
  const note = draft ?? current.data ?? blank;
  const canSave = daily ? !!note.day && (!!note.id || !!note.title.trim() || note.blocks.some(b => b.value.trim())) :
    !!note.title.trim() && (flow ? note.steps.length > 0 && note.steps.every(s => s.title.trim()) :
      !!note.version.trim() && note.blocks.some(b => b.value.trim()));
  const checks = useQuery({ queryKey: ['noteChecks', scopes, note.version, archive], gcTime: 0,
    enabled: /^\d+\.\d+\.\d+$/.test(note.version),
    queryFn: ({ signal }) => Promise.all(scopes.map(scope =>
      request<ReviewArchive>({ action: 'read', scope, version: note.version }, signal))) });
  const save = useMutation({ mutationFn: () => notes<{ id: number; revision: number }>({ action: 'save', note }),
    retry: false, onSuccess: async result => {
      if (id) await current.refetch();
      select(result.id);
      edit(undefined);
      void list.refetch();
    } });
  const { leave, prompt } = useReviewDraft(!!draft, save.isPending || loading);
  function choose(next: number) {
    leave(() => { edit(undefined); save.reset(); select(next); });
  }
  function change(patch: Partial<Note>) { edit({ ...note, ...patch }); }
  const reuse = useMutation({
    mutationFn: (id: string) => notes<Note>({ action: 'read', project: project.id, id: Number(id) }),
    onSuccess: saved => {
      if (saved.kind === 'capture' && saved.blocks.length + note.blocks.length <= 200) {
        change({ blocks: [...note.blocks, ...saved.blocks] });
      } else throw new Error('noteLimit');
    },
    onSettled: () => load(false),
  });
  const links = checks.data?.flatMap(a => a.items.map(i => ({
    value: a.scope + '/' + i.id, label: i.localized ? t(i.title) : i.title,
  }))) ?? [];
  if (note.check && !links.some(link => link.value === note.check)) links.push({ value: note.check, label: note.check });
  const kinds = ['work', 'todo', 'private'] as const;
  return <Modal title={t(flow ? 'flows' : daily ? 'daily' : 'noteCapture')} description={project.name} closeLabel={t('close')} onDismiss={() => leave(close)}>
    <div className="review-focus">
      <nav className="custom-scrollbar">
        <button className="action" onClick={() => choose(0)}>+ {t('noteNew')}</button>
        <input className="review-path" aria-label={t('search')} value={filter} placeholder={t('search')} onChange={e => search(e.target.value)} />
        {list.isError && <p className="error">{t('noteError')}</p>}
        {list.data?.filter(n => !n.archived && (!linked || n.version === version && (n.check === linked.check || linked.sources?.includes(n.check))) && (flow ? n.kind === 'template' || n.kind === 'run' : daily ? kinds.some(k => n.kind === k) : n.kind === 'capture') && [n.day, n.version, n.title, n.words].join(' ').toLowerCase().includes(filter.toLowerCase())).map(n =>
          <button key={n.id} aria-current={id === n.id} onClick={() => choose(n.id)}>{flow && t(n.kind) + ' · ' + (n.kind === 'run' ? n.day + ' #' + n.id + ' · ' : '')}{daily && n.day + ' · ' + t(n.kind) + (n.done ? ' ✓ ' : ' ')}{n.version} · {n.title || n.words?.slice(0, 48) || (n.preview?.length === 0 ? '—' : t('noteImage'))}</button>)}
      </nav>
      {id && !current.data ? current.isError ? <p className="error">{t('noteError')}</p> : <Loading label={t('loading')} /> :
        <fieldset className="review-panel custom-scrollbar" disabled={loading || save.isPending} key={id}>
          <div className="review-options">
            <button className="action primary" onClick={() => save.mutate()}
              disabled={!draft || !canSave}>{t('save')}</button>
            {flow && note.kind === 'template' && !!note.id && <button className="action" disabled={!!draft}
              onClick={() => { edit(startRun(note, dateKey(new Date()))); select(0); }}>{t('startFlow')}</button>}
            {save.error && <span role="alert" className="error">{t(save.error.message === 'reviewChanged' ? 'reviewChanged' : 'noteError')}</span>}
          </div>
          {daily && <div className="review-options">
            <input type="date" className="review-path" value={note.day} aria-label={t('daily')} onChange={e => change({ day: e.target.value })} />
            <SelectMenu label={t('daily')} value={note.kind} onChange={kind => change({ kind: kind as Note['kind'], done: false })}
              options={kinds.map(value => ({ value, label: t(value) }))} />
            {note.kind === 'todo' && <label><input type="checkbox" checked={note.done} onChange={e => change({ done: e.target.checked })} />{t('todoDone')}</label>}
            <SelectMenu label={t('noteCapture')} value="-" onChange={value => { if (value !== '-') { load(true); reuse.mutate(value); } }}
              options={[{ value: '-', label: '+ ' + t('noteCapture') }, ...(list.data ?? []).filter(n => n.kind === 'capture')
                .map(n => ({ value: String(n.id), label: n.version + ' · ' + n.title }))]} />
            {reuse.isError && <span className="error">{t('noteError')}</span>}
          </div>}
          <label>{t('noteTitle')}<input className="review-path" maxLength={256} value={note.title} onChange={e => change({ title: e.target.value })} /></label>
          <label>{t('appVersion')}<input className="review-path" maxLength={40} readOnly={!!linked} value={note.version}
            onChange={e => change({ version: e.target.value, check: '', steps: note.steps.map(s => ({ ...s, check: '' })) })} /></label>
          {flow ? <Workflow note={note} change={change} links={links} captures={(list.data ?? []).filter(n => n.kind === 'capture')} /> : <>
          <div className="review-options">{t('review')}
            <SelectMenu label={t('review')} disabled={!!linked} value={note.check || '-'} onChange={value => change({ check: value === '-' ? '' : value })}
              options={[{ value: '-', label: t('noteUnlinked') }, ...links]} />
          </div>
          <NoteBlocks blocks={note.blocks} loading={load} change={blocks => change({ blocks })} />
          </>}
        </fieldset>}
    </div>
    {prompt}
  </Modal>;
}
