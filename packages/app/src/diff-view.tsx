import { useEffect, useRef, useState } from 'react';
import { RefreshCw, WrapText, X } from 'lucide-react';
import { routes } from '@twist/core';
import { workspaceRequest } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, DiffPage, DiffPosition, HistorySelection } from '@twist/types';
import { IconButton, Loading } from '@twist/ui';
import { WorktreeSource, type SourceLink } from './worktree-source';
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

export function DiffView({ id, file, side, history, name, close, wrapped, toggle, position, link }: {
  link?: SourceLink;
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
      {link && <WorktreeSource link={link} id={id} path={path} history={history} available={available && !loading && !error}
        point={() => visibleLine(output.current!)} />}
      <IconButton label={t('wordWrap')} ref={button} aria-pressed={wrapped}
        className={'icon-button' + (wrapped ? ' active' : '')} onClick={toggle}><WrapText size={16} /></IconButton>
      <IconButton label={t('close')} onClick={close}><X size={16} /></IconButton>
    </div>
    {loading && <Loading label={t('loading')} />}
    {error && <p className="empty" role="alert">{t(error)}
      <IconButton label={t('refresh')} onClick={() => setRetry(n => n + 1)}><RefreshCw size={14} /></IconButton></p>}
    <div ref={output} className="git-diff custom-scrollbar" />
  </div>;
}
