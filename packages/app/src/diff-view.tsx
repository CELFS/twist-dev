import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FilePenLine, RefreshCw, WrapText, X } from 'lucide-react';
import { routes } from '@twist/core';
import { workspaceRequest } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, DiffPage, DiffPosition, HistorySelection } from '@twist/types';
import { IconButton, Loading } from '@twist/ui';
import { showDiff } from './diff-window.js';

function visibleLine(output: HTMLElement) {
  const frame = output.getBoundingClientRect();
  let context: { lineNumber: number; match: string } | undefined;
  for (const row of output.querySelectorAll<HTMLElement>('span[data-line]')) {
    const rect = row.getBoundingClientRect();
    if (rect.top >= frame.bottom) break;
    if (rect.bottom <= frame.top) continue;
    const point = { lineNumber: Number(row.dataset.line), match: (row.textContent ?? '').slice(1).replace(/\r?\n$/, '') };
    if (row.classList.contains('added')) return point;
    context ??= point;
  }
  return context;
}

export function DiffView({ id, file, side, history, name, close, wrapped, toggle, position, openSource, blocked }: {
  blocked: boolean;
  openSource: (project: number, path: string, point?: { lineNumber: number; match: string }) => void;
  position: React.RefObject<DiffPosition>;
  id: number; close: () => void; wrapped: boolean; toggle: () => void;
} & ({ file: Change; side: ChangeSide; history?: never; name?: never } |
  { history: HistorySelection; name: string; file?: never; side?: never })) {
  const { t } = useLocale();
  const output = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const fileId = history ? history.file : file.id;
  const stamp = file?.stamp ?? '';
  const path = history ? history.path : file.path;
  const [available, allow] = useState(false);
  const [opening, spin] = useState(false);
  const [sourceError, warn] = useState('');
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    spin(false);
    warn('');
    return () => { request.current?.abort(); request.current = null; };
  }, [id, fileId, side, stamp, retry, history, blocked, error]);
  async function editSource() {
    if (request.current || blocked || !available || loading || error) return;
    const controller = request.current = new AbortController();
    const point = visibleLine(output.current!);
    spin(true);
    warn('');
    try {
      // Check the live checkout through the regular file reader. Never seed the editor from a patch.
      await workspaceRequest(routes.files, id, { action: 'read', path, version: '' }, controller.signal);
      if (!controller.signal.aborted) openSource(id, path, point);
    } catch (err) {
      if (!controller.signal.aborted) warn((err as Error).message);
    } finally {
      if (request.current === controller) { request.current = null; spin(false); }
    }
  }
  const noDiff = t('noDiff');
  const emptyFile = t('emptyFile');
  useEffect(() => {
    const controller = new AbortController();
    const target = output.current!;
    const fail = (err: Error) => {
      if (controller.signal.aborted) return;
      setError(err.message);
      controller.abort();
      target.replaceChildren();
      setLoading(false);
    };
    setLoading(true);
    allow(false);
    setError('');
    void showDiff(target, controller.signal, (page, version, signal) => workspaceRequest<DiffPage>(
      routes.git, id, history ? {
        action: 'viewHistoryDiff', file: fileId, history: history.history, target: history.target,
        logPage: history.logPage, page: String(page), version,
      } : { action: 'viewDiff', file: fileId, side, page: String(page), version, stamp }, signal,
    ).then(result => {
      if (!page && !signal.aborted) allow(result.sourcePath === path);
      return result;
    }), position.current, fail, button.current!, { emptyFile, noDiff })
      .then(() => { if (!controller.signal.aborted) setLoading(false); }, fail);
    return () => {
      controller.abort();
      target.replaceChildren();
    };
  }, [id, path, fileId, stamp, side, history, retry, noDiff, emptyFile]);
  return <div className="editor-panel">
    <div className="editor-bar">
      {history && <strong className="accent max-w-1/2 truncate" title={name + ' · ' + history.label}>{name} · {history.label}</strong>}
      <span className="truncate" title={path}>{path}</span>
      <IconButton label={t(!available && !loading ? 'sourceUnavailable' : 'editWorktreeFile')}
        disabled={blocked || loading || !available || !!error || opening} loading={opening} onClick={editSource}>
        <FilePenLine size={16} />
      </IconButton>
      <IconButton label={t('wordWrap')} ref={button} aria-pressed={wrapped}
        className={'icon-button' + (wrapped ? ' active' : '')} onClick={toggle}><WrapText size={16} /></IconButton>
      <IconButton label={t('close')} onClick={close}><X size={16} /></IconButton>
    </div>
    {sourceError && <p className="error p-2 text-sm" role="alert">{t(sourceError)}</p>}
    {loading && <Loading label={t('loading')} />}
    {error && <p className="empty" role="alert">{t(error)}
      <IconButton label={t('refresh')} onClick={() => setRetry(n => n + 1)}><RefreshCw size={14} /></IconButton></p>}
    <div ref={output} className="git-diff custom-scrollbar" />
  </div>;
}
