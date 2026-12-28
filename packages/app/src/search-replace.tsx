import { useRef, useState } from 'react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { FileContent, FileMatch, Project } from '@twist/types';
import { Modal, Spinner } from '@twist/ui';
import type { FileTab } from './file-tabs';

export type SearchHit = FileMatch & { project: number };
export interface Replacement {
  tab: FileTab; text: string;
}

export function substitute(text: string, matches: SearchHit[]) {
  let start = 0;
  const output: string[] = [];
  for (const { edit } of matches) {
    if (!edit || edit.from < start || edit.to < edit.from || edit.to > text.length ||
      text.slice(edit.from, edit.to) !== edit.before) throw new Error('diskChanged');
    output.push(text.slice(start, edit.from), edit.after);
    start = edit.to;
  }
  return output.join('') + text.slice(start);
}

export async function applyMatches(hits: SearchHit[], tabs: FileTab[], valid: () => boolean,
  saved: (changes: Replacement[]) => void, report: (count: number) => void) {
  const files = new Map<string, SearchHit[]>();
  for (const hit of hits) {
    const key = JSON.stringify([hit.project, hit.path]);
    if (!files.has(key)) files.set(key, []);
    files.get(key)!.push(hit);
  }
  const staged = [];
  let bytes = 0;
  // Check every selected file before the first write. Each save rechecks the same version under the checkout lock.
  for (const matches of files.values()) {
    const { path, project, edit } = matches[0]!;
    const tab = tabs.find(t => t.project === project && t.path === path);
    const draft = tab?.draft.current;
    if (!valid() || !edit || !!draft !== edit.draft || (draft && draft.base.version !== edit.version)) throw new Error('diskChanged');
    const disk = await workspaceRequest<FileContent>(routes.files, project, { action: 'read', path, version: '' });
    if (disk.version !== edit.version || matches.some(hit =>
      hit.edit?.version !== disk.version || hit.edit.draft !== edit.draft)) throw new Error('diskChanged');
    const text = substitute(draft?.text ?? disk.text, matches);
    bytes += text.length;
    if (bytes > 16 * 1024 * 1024) throw new Error('searchPreviewLimit');
    staged.push({ path, project, text, version: disk.version, draft, tab, count: matches.length });
  }
  const changes: Replacement[] = [];
  let done = 0;
  for (const { path, project, text, version, draft, tab, count } of staged) {
    if (!valid() || tab?.draft.current !== draft) throw new Error('diskChanged');
    if (tab && draft) { changes.push({ tab, text }); continue; }
    await workspaceRequest(routes.files, project, { action: 'save', path, version, text });
    report(done += count);
  }
  if (!valid()) throw new Error('diskChanged');
  saved(changes);
  report(hits.length);
}

export function ReplacePreview({ hits, projects, tabs, valid, close, busy }: {
  hits: SearchHit[]; projects: Project[]; tabs: FileTab[]; valid: () => boolean;
  close: (changed: boolean) => void; busy: (active: boolean, changes?: Replacement[]) => void;
}) {
  const { t } = useLocale();
  const [selected, select] = useState(() => new Set(hits));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [count, report] = useState(0);
  const running = useRef(false);
  const cancel = () => { if (!running.current) close(!!error); };
  async function confirm() {
    if (!valid() || running.current || !selected.size || error) return;
    running.current = true;
    setPending(true);
    busy(true);
    try {
      await applyMatches(hits.filter(hit => selected.has(hit)), tabs, valid, changes => busy(false, changes), report);
      close(true);
    } catch (err) {
      busy(false);
      setError((err as Error).message);
    } finally {
      running.current = false;
      setPending(false);
    }
  }
  return <Modal title={t('previewChanges')} description={t('replaceNotice')} closeLabel={t('close')} onDismiss={cancel}>
    <div className="replace-list custom-scrollbar">
      {hits.map((hit, index) => <label key={index} className="flex items-start gap-2">
        <input type="checkbox" disabled={pending || !!error} checked={selected.has(hit)} onChange={e => {
          const next = new Set(selected);
          if (e.target.checked) next.add(hit);
          else next.delete(hit);
          select(next);
        }} />
        <span className="min-w-0">
          {projects.find(p => p.id === hit.project)?.name} · {hit.path}:{hit.line}:{hit.column}
          {hit.edit!.draft && <span className="muted"> · {t('replaceDraft')}</span>}
          <code><del>{hit.edit!.before || '∅'}</del> → <ins>{hit.edit!.after || '∅'}</ins></code>
        </span>
      </label>)}
    </div>
    {error && <p role="alert" className="error">{t('replaceStopped', { count })} {t(error)}</p>}
    <div className="mt-2 flex flex-wrap justify-end gap-2">
      <button type="button" className="action" disabled={pending} onClick={cancel}>{t('cancel')}</button>
      <button type="button" className="action primary" disabled={pending || !!error || !selected.size}
        onClick={confirm}>{pending && <Spinner />}{t('replaceSelected', { count: selected.size })}</button>
    </div>
  </Modal>;
}
