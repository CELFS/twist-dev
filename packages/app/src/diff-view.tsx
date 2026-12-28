import { useEffect, useRef, useState } from 'react';
import { Circle, RefreshCw, WrapText, X } from 'lucide-react';
import { routes } from '@twist/core';
import { workspaceRequest } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, DiffPage, DiffPosition, HistorySelection } from '@twist/types';
import { IconButton, Loading } from '@twist/ui';
import { showDiff } from './diff-window.js';
import { sideLabel } from './git-panel';

export function DiffView({ id, file, side, history, name, close, wrapped, toggle, position }: {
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
  const source = history ? name + ' · ' + history.label : t(side === 'changes' ? 'unstagedChanges' : sideLabel[side]);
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
    setError('');
    void showDiff(target, controller.signal, (page, version, signal) => workspaceRequest<DiffPage>(
      routes.git, id, history ? {
        action: 'viewHistoryDiff', file: fileId, history: history.history, target: history.target,
        logPage: history.logPage, page: String(page), version,
      } : { action: 'viewDiff', file: fileId, side, page: String(page), version, stamp }, signal,
    ), position.current, fail, button.current!, { emptyFile, noDiff })
      .then(() => { if (!controller.signal.aborted) setLoading(false); }, fail);
    return () => {
      controller.abort();
      target.replaceChildren();
    };
  }, [id, fileId, stamp, side, history, retry, noDiff, emptyFile]);
  return <div className="editor-panel">
    <div className="editor-bar">
      {history || side === 'conflict' ? <strong className="accent max-w-1/2 truncate" title={source}>{source}</strong> :
        <strong className="accent shrink-0" title={source} role="img" aria-label={source}>
          <Circle size={10} fill={side === 'staged' ? 'currentColor' : 'none'} aria-hidden />
        </strong>}
      <span className="truncate" title={[path, source, t('readOnly')].join(' · ')}>{path}</span>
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
