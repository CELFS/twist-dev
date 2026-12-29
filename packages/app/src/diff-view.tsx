import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRightLeft, ChevronDown, ChevronUp, FileText, RefreshCw, Rows3, WrapText, X } from 'lucide-react';
import { routes } from '@twist/core';
import { workspaceRequest } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, DiffPage, DiffPosition, HistoryMode, HistorySelection } from '@twist/types';
import { IconButton, Loading } from '@twist/ui';
import { ChangeButtons, type FileActions } from './change-files';
import { EditorPath } from './editor-path';
import { WorktreeSource, type SourceLink } from './worktree-source';
import { showDiff, type DiffNavigation, type DiffSearch } from './diff-window.js';
import { DiffFind } from './diff-find';

function visibleLine(output: HTMLElement) {
  const frame = output.getBoundingClientRect();
  let context: { lineNumber: number; match: string } | undefined;
  let added: typeof context;
  for (const row of output.querySelectorAll<HTMLElement>('span[data-line]')) {
    const rect = row.getBoundingClientRect();
    if (rect.top >= frame.bottom) break;
    if (rect.bottom <= frame.top) continue;
    const point = { lineNumber: Number(row.dataset.line), match: (row.textContent ?? '').slice(1).replace(/\r?\n$/, '') };
    if (row.hasAttribute('aria-current')) return point;
    if (row.classList.contains('added')) added ??= point;
    context ??= point;
  }
  return added ?? context;
}

export function DiffView({ id, file, side, history, name, close, wrapped, toggle, position, link, fileHistory, actions }: {
  actions?: FileActions;
  fileHistory?: React.ReactNode;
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
  const [navigation, navigate] = useState<DiffNavigation>({});
  const [search, setSearch] = useState<DiffSearch>();
  const fileId = history ? history.file : file.id;
  const stamp = file?.stamp ?? '';
  const path = history ? history.path : file.path;
  const [available, allow] = useState(false);
  const [oldPath, setOldPath] = useState<string>();
  const [mode, choose] = useState<HistoryMode>(() => position.current.mode ?? 'hunks');
  const nextMode = mode === 'hunks' ? 'full' : 'hunks';
  const ViewIcon = nextMode === 'full' ? FileText : Rows3;
  const canSwitch = side !== 'conflict';
  const positions = useRef<Partial<Record<HistoryMode, DiffPosition>>>({});
  const original = oldPath ?? file?.old;
  const noNewline = t('diffNoNewline');
  const noDiff = t('noDiff');
  const emptyFile = t('emptyFile');
  useLayoutEffect(() => {
    const controller = new AbortController();
    const target = output.current!;
    const fail = (err: Error) => {
      if (controller.signal.aborted) return;
      setError(err.message);
      setSearch(undefined);
      controller.abort();
      target.replaceChildren();
      setLoading(false);
    };
    setLoading(true);
    setSearch(undefined);
    navigate({});
    allow(false);
    setError('');
    setOldPath(undefined);
    const request: Record<string, string> = history ? {
      action: 'viewHistoryDiff', history: history.history, target: history.target, logPage: history.logPage,
    } : { action: 'viewDiff', side, stamp };
    if (canSwitch) request.mode = mode;
    void showDiff(target, controller.signal, (page, version, signal) => workspaceRequest<DiffPage>(
      routes.git, id, { ...request, file: fileId, page: String(page), version }, signal,
    ).then(result => {
      if (!page && !signal.aborted) {
        allow(result.sourcePath === path);
        setOldPath(result.oldPath);
      }
      return result;
    }), position.current, fail, button.current!, { emptyFile, noDiff, noNewline }, navigate, setSearch)
      .then(() => { if (!controller.signal.aborted) setLoading(false); }, fail);
    return () => {
      controller.abort();
      target.replaceChildren();
    };
  }, [id, path, fileId, stamp, side, history, retry, mode, canSwitch, noDiff, emptyFile, noNewline]);
  return <div className="editor-panel">
    <div className="editor-bar diff-bar">
      {history && <strong className="accent max-w-1/2 truncate" title={name + ' · ' + history.label}>{name} · {history.label}</strong>}
      <EditorPath path={path} original={original} />
      {canSwitch && <IconButton className="icon-button diff-switch"
        label={t('switchClient', { target: t(nextMode === 'full' ? 'diffFullFile' : 'diffHunks') })}
        onClick={() => {
          positions.current[mode] = position.current;
          position.current = positions.current[nextMode] ?? { mode: nextMode };
          choose(nextMode);
        }}>
        <ViewIcon size={16} aria-hidden />
        <ArrowRightLeft size={14} aria-hidden />
      </IconButton>}
      {file && actions && side === 'changes' && <ChangeButtons {...actions} file={file} side={side}
        disabled={actions.disabled || loading || !!error} />}
      {fileHistory}
      {(navigation.previous || navigation.next) && !error && <>
        <IconButton label={t('previousChange')} disabled={!navigation.previous} onClick={navigation.previous}>
          <ChevronUp size={16} aria-hidden />
        </IconButton>
        <IconButton label={t('nextChange')} disabled={!navigation.next} onClick={navigation.next}>
          <ChevronDown size={16} aria-hidden />
        </IconButton>
      </>}
      {link && <WorktreeSource link={link} id={id} path={path} history={history} available={available && !loading && !error}
        point={() => visibleLine(output.current!)} />}
      <IconButton label={t('wordWrap')} ref={button} aria-pressed={wrapped}
        className={'icon-button' + (wrapped ? ' active' : '')} onClick={toggle}><WrapText size={16} /></IconButton>
      <IconButton label={t('close')} onClick={close}><X size={16} /></IconButton>
    </div>
    {file?.conflict && <p className="error px-2 text-sm" role="status">{t('gitConflictHint')}</p>}
    {loading && <Loading label={t('loading')} />}
    {error && <p className="empty" role="alert">{t(error)}
      <IconButton label={t('refresh')} onClick={() => setRetry(n => n + 1)}><RefreshCw size={14} /></IconButton></p>}
    <DiffFind search={search} output={output} />
    <div ref={output} tabIndex={-1} data-diff-mode={canSwitch ? mode : undefined} className="git-diff custom-scrollbar" />
  </div>;
}
