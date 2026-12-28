import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Note, NoteIndex, Project, ReviewArchive } from '@twist/types';
import { Loading, Modal, SelectMenu } from '@twist/ui';
import { request } from './review-archive';
import { useReviewDraft } from './review-draft';
import { NoteBlocks } from './note-blocks';

export async function notes<T>(body: object, signal?: AbortSignal): Promise<T> {
  const result = await fetch(routes.notebook, { method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1' },
    signal: signal ?? AbortSignal.timeout(20000), body: JSON.stringify(body) });
  if (!result.ok) throw new Error(result.status === 409 ? 'reviewChanged' : 'noteError');
  return result.json();
}

export function Notebook({ project, version, scopes, close }: {
  project: Project; version: string; scopes: string[]; close: () => void;
}) {
  const { t } = useLocale();
  const [id, select] = useState(0);
  const [draft, edit] = useState<Note>();
  const [filter, search] = useState('');
  const [loading, load] = useState(false);
  const list = useQuery({ queryKey: ['notes', project.id], gcTime: 0,
    queryFn: ({ signal }) => notes<NoteIndex[]>({ action: 'list', project: project.id }, signal) });
  const current = useQuery({ queryKey: ['note', project.id, id], enabled: !!id, gcTime: 0,
    queryFn: ({ signal }) => notes<Note>({ action: 'read', project: project.id, id }, signal) });
  const blank: Note = { id: 0, revision: 0, project: project.id, kind: 'capture', version, title: '', check: '', blocks: [] };
  const note = draft ?? current.data ?? blank;
  const checks = useQuery({ queryKey: ['noteChecks', scopes, note.version], gcTime: 0,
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
  const links = checks.data?.flatMap(a => a.items.map(i => ({
    value: a.scope + '/' + i.id, label: i.localized ? t(i.title) : i.title,
  }))) ?? [];
  return <Modal title={t('noteCapture')} description={project.name} closeLabel={t('close')} onDismiss={() => leave(close)}>
    <div className="review-focus">
      <nav className="custom-scrollbar">
        <button className="action" onClick={() => choose(0)}>+ {t('noteNew')}</button>
        <input className="review-path" aria-label={t('search')} value={filter} placeholder={t('search')} onChange={e => search(e.target.value)} />
        {list.isError && <p className="error">{t('noteError')}</p>}
        {list.data?.filter(n => (n.version + ' ' + n.title).toLowerCase().includes(filter.toLowerCase())).map(n =>
          <button key={n.id} aria-current={id === n.id} onClick={() => choose(n.id)}>{n.version} · {n.title}</button>)}
      </nav>
      {id && !current.data ? current.isError ? <p className="error">{t('noteError')}</p> : <Loading label={t('loading')} /> :
        <fieldset className="review-panel custom-scrollbar" disabled={loading || save.isPending} key={id}>
          <div className="review-options">
            <button className="action primary" onClick={() => save.mutate()}
              disabled={!draft || !note.title.trim() || !note.version.trim() || !note.blocks.some(b => b.value.trim())}>{t('save')}</button>
            {save.error && <span role="alert" className="error">{t(save.error.message === 'reviewChanged' ? 'reviewChanged' : 'noteError')}</span>}
          </div>
          <label>{t('noteTitle')}<input className="review-path" maxLength={256} value={note.title} onChange={e => change({ title: e.target.value })} /></label>
          <label>{t('appVersion')}<input className="review-path" maxLength={40} value={note.version}
            onChange={e => change({ version: e.target.value, check: '' })} /></label>
          <div className="review-options">{t('review')}
            <SelectMenu label={t('review')} value={note.check || '-'} onChange={value => change({ check: value === '-' ? '' : value })}
              options={[{ value: '-', label: t('noteUnlinked') }, ...links]} />
          </div>
          <NoteBlocks blocks={note.blocks} loading={load} change={blocks => change({ blocks })} />
        </fieldset>}
    </div>
    {prompt}
  </Modal>;
}
