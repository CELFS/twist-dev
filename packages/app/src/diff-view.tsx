import { useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRightLeft, ChevronDown, ChevronUp, FileText, RefreshCw, Rows3, WrapText, X } from 'lucide-react';
import { routes } from '@twist/core';
import { readGit, reportGitError, workspaceRequest } from '@twist/client';
import { GitReadError } from './git-read-error';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, DiffPage, DiffPosition, HistoryMode, HistorySelection } from '@twist/types';
import { IconButton, Loading } from '@twist/ui';
import { ChangeButtons, type FileActions } from './change-files';
import { EditorPath } from './editor-path';
import { WorktreeSource, type SourceLink } from './worktree-source';
import { showDiff, type DiffNavigation, type DiffSearch } from './diff-window.js';
import { DiffHint } from './diff-hint';
import type { DiffCursor } from './diff-lines';
import { DiffFind } from './diff-find';
import { CommandWorkspace } from './context-menu';

const modeKey = 'twist.diffMode';
let sessionMode: HistoryMode | undefined;

function readMode(): HistoryMode | undefined {
  if (sessionMode) return sessionMode;
  try {
    const value = localStorage.getItem(modeKey);
    return value === 'hunks' || value === 'full' ? value : undefined;
  } catch { return undefined; }
}

function watchMode(refresh: () => void) {
  function sync(event: StorageEvent) {
    if (event.key === modeKey || event.key === null) {
      sessionMode = undefined;
      refresh();
    }
  }
  window.addEventListener('storage', sync);
  window.addEventListener(modeKey, refresh);
  return () => {
    window.removeEventListener('storage', sync);
    window.removeEventListener(modeKey, refresh);
  };
}

function chooseMode(mode: HistoryMode) {
  try {
    localStorage.setItem(modeKey, mode);
    sessionMode = undefined;
  } catch { sessionMode = mode; }
  window.dispatchEvent(new Event(modeKey));
}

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

export function DiffView({ id, file, side, history, name, close, wrapped, toggle, position, link, fileHistory, actions, version, review }: {
  version?: string;
  review?: { open: (selection: HistorySelection) => void; leave: (visit: () => void) => void };
  actions?: FileActions;
  fileHistory?: React.ReactNode;
  link?: SourceLink;
  position: React.RefObject<DiffPosition>;
  id: number; close: () => void; wrapped: boolean; toggle: () => void;
} & ({ file: Change; side: ChangeSide; history?: never; name?: never } |
  { history: HistorySelection; name: string; file?: never; side?: never })) {
  const { t } = useLocale();
  const { notify } = useContext(CommandWorkspace)!;
  const output = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<Error | true>();
  const manualRefresh = useRef(false);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [hasChanges, setHasChanges] = useState(false);
  const [navigation, navigate] = useState<DiffNavigation>({});
  const [cursor, select] = useState<{ read: DiffCursor; request: Record<string, string> }>();
  const [search, setSearch] = useState<DiffSearch>();
  const fileId = history ? history.file : file.id;
  const stamp = file?.stamp ?? '';
  const path = history ? history.path : file.path;
  const [available, allow] = useState(false);
  const [oldPath, setOldPath] = useState<string>();
  const preference = useSyncExternalStore(watchMode, readMode);
  const canSwitch = side !== 'conflict';
  const mode = canSwitch ? preference ?? position.current.mode ?? 'hunks' : 'hunks';
  const nextMode = mode === 'hunks' ? 'full' : 'hunks';
  const ViewIcon = nextMode === 'full' ? FileText : Rows3;
  const positions = useRef<Partial<Record<HistoryMode, DiffPosition>>>({});
  const original = oldPath ?? file?.old;
  const noNewline = t('diffNoNewline');
  const noDiff = t('noDiff');
  const emptyFile = t('emptyFile');
  useLayoutEffect(() => {
    if (canSwitch && mode !== (position.current.mode ?? 'hunks')) {
      positions.current[position.current.mode ?? 'hunks'] = position.current;
      position.current = positions.current[mode] ?? { mode };
    }
    const controller = new AbortController();
    let manual = manualRefresh.current;
    manualRefresh.current = false;
    const target = output.current!;
    const fail = (err: Error) => {
      if (controller.signal.aborted) return;
      if (manual) reportGitError(id, err);
      setError(manual || err);
      setSearch(undefined);
      controller.abort();
      target.replaceChildren();
      setLoading(false);
    };
    setLoading(true);
    setSearch(undefined);
    setHasChanges(false);
    navigate({});
    allow(false);
    setError(undefined);
    setOldPath(undefined);
    const request: Record<string, string> = history ? {
      action: 'viewHistoryDiff', history: history.history, target: history.target, logPage: history.logPage,
    } : { action: 'viewDiff', side, stamp };
    if (canSwitch) request.mode = mode;
    void showDiff(target, controller.signal, async (page, version, signal, interactive) => {
      const payload = { ...request, file: fileId, page: String(page), version };
      const result = manual || interactive ? await workspaceRequest<DiffPage>(routes.git, id, payload, signal) :
        await readGit<DiffPage>(id, payload, signal);
      if (!page && !signal.aborted) {
        manual = false;
        // Keep the toolbar height stable even when neither arrow has a target at the current row.
        setHasChanges(result.changes.length > 0);
        allow(result.sourcePath === path);
        setOldPath(result.oldPath);
      }
      return result;
    }, position.current, fail, button.current!, { emptyFile, noDiff, noNewline }, navigate, setSearch, path,
      () => notify('copyFailed', '', id), read => select(read ? { read, request: { ...request, file: fileId } } : undefined))
      .then(() => { if (!controller.signal.aborted) setLoading(false); }, fail);
    return () => {
      controller.abort();
      target.replaceChildren();
    };
  }, [id, path, fileId, stamp, side, history, retry, mode, canSwitch, noDiff, emptyFile, noNewline, notify]);
  return <div className="editor-panel">
    <div className="editor-bar diff-bar">
      {history && <strong className="accent max-w-1/2 truncate" title={name + ' · ' + history.label}>{name} · {history.label}</strong>}
      <EditorPath path={path} original={original}>
        <DiffHint output={output} project={id} cursor={cursor} version={history?.history ?? version}
          file={file} review={review} />
      </EditorPath>
      {canSwitch && <IconButton className="icon-button diff-switch"
        label={t('switchClient', { target: t(nextMode === 'full' ? 'diffFullFile' : 'diffHunks') })}
        onClick={() => chooseMode(nextMode)}>
        <ViewIcon size={16} aria-hidden />
        <ArrowRightLeft size={14} aria-hidden />
      </IconButton>}
      {file && actions && side === 'changes' && <ChangeButtons {...actions} file={file} side={side}
        disabled={actions.disabled || loading || !!error} />}
      {fileHistory}
      {hasChanges && !error && <>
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
    {error && <div className="empty">
      {error !== true && <GitReadError error={error} />}
      <IconButton label={t('refresh')} onClick={() => { manualRefresh.current = true; setRetry(n => n + 1); }}>
        <RefreshCw size={14} />
      </IconButton>
    </div>}
    <DiffFind search={search} output={output} />
    <div ref={output} tabIndex={-1} data-diff-mode={canSwitch ? mode : undefined} className="git-diff custom-scrollbar" />
  </div>;
}
