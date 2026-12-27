import { Fragment, useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronDown, CircleUserRound, RefreshCw, Undo2 } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { HistoryEntry, HistoryFile, HistoryPage, HistoryRefs, HistorySelection, Project } from '@twist/types';
import { IconButton, Loading, Modal, Spinner } from '@twist/ui';
import { ChangeIcon } from './change-icon';
import type { Git } from './git-panel';

export function useCommitHistory(id: number | undefined, version: string | undefined, enabled: boolean, expanded = false) {
  const ready = !!id && !!version && enabled;
  const query = useInfiniteQuery({
    queryKey: ['history', id, version], initialPageParam: 0,
    enabled: ready && expanded, retry: false, gcTime: 0, staleTime: Infinity, networkMode: 'always',
    queryFn: ({ pageParam, signal }) => workspaceRequest<HistoryPage>(routes.git, id!, {
      action: 'viewHistory', page: String(pageParam), version: version!,
    }, signal),
    getNextPageParam: (page, pages) => page.more ? pages.length : undefined,
  });
  const entries = useMemo(() => query.data?.pages.flatMap(page => page.entries) ?? [], [query.data]);
  return { ready, version, query, entries };
}

export type History = ReturnType<typeof useCommitHistory>;
export interface HistoryView {
  selected?: HistorySelection;
  open: (next: HistorySelection) => void;
}
interface FileProps extends HistoryView {
  id: number; history: string; target: string; logPage: string; label: string; enabled: boolean;
}

export function HistoryFiles({ id, history, target, logPage, label, enabled, open, selected }: FileProps) {
  const { t } = useLocale();
  const query = useQuery({
    queryKey: ['historyFiles', id, history, target, logPage], enabled,
    retry: false, gcTime: 0, networkMode: 'always', staleTime: Infinity,
    queryFn: ({ signal }) => workspaceRequest<HistoryFile[]>(routes.git, id,
      { action: 'viewHistoryFiles', history, target, logPage }, signal),
  });
  if (query.error) return <HistoryError message={query.error.message} retry={() => query.refetch()} />;
  if (!query.data) return <Loading compact label={t('loading')} />;
  if (!query.data.length) return <p className="history-note">{t('noDiff')}</p>;
  return <div className="history-children">
    {query.data.map(file => <button key={file.id} className="history-line history-file" disabled={file.blocked}
      aria-pressed={selected?.project === id && selected.file === file.id}
      title={file.blocked ? t('protectedFile') : file.path}
      onClick={() => open({ kind: 'history', project: id, history, target, logPage, label, file: file.id, path: file.path })}>
      <ChangeIcon name={file.path.split('/').at(-1)!} /><span className="truncate flex-1">{file.path}</span>
      <span className="change-state" data-state={file.state}>{file.state}</span>
    </button>)}
  </div>;
}

export function HistoryError({ message, retry }: { message: string; retry: () => void }) {
  const { t } = useLocale();
  return <div role="alert" className="error flex items-center justify-between px-2">
    {t(message)}<IconButton label={t('refresh')} onClick={retry}><RefreshCw size={14} /></IconButton>
  </div>;
}

interface ListProps extends HistoryView {
  history: History; git: Git; project: Project; refs?: HistoryRefs; editing: boolean;
}

export function HistoryList({ history, project, git, refs, editing, ...view }: ListProps) {
  const { t, i18n } = useLocale();
  const { query, ready, entries } = history;
  const { status, run } = git;
  const pending = git.operation?.action;
  const [target, confirm] = useState<{ entry: HistoryEntry; page: number }>();
  const date = useMemo(() => new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'short', timeStyle: 'short',
  }), [i18n.language]);
  const day = useMemo(() => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }), [i18n.language]);
  if (!status) return null;
  const inProgress = query.data?.pages.at(-1)?.pending;
  const reason = status.head === '(detached)' ? 'detached' :
    editing || status.files.length ? 'revertDirty' : inProgress ? 'operationPending' :
    !ready || query.isError ? 'staleGit' : undefined;
  const canRevert = target && !reason && target.entry.singleParent &&
    query.data?.pages[target.page]?.entries.some(entry => entry.oid === target.entry.oid);
  return <>
    {query.isPending && ready && <Loading label={t('loading')} />}
    {query.isSuccess && !entries.length && <p className="history-note">{t('noCommits')}</p>}
    {query.data?.pages.map((page, index, pages) => page.entries.map((entry, pos) => {
      const previous = pos ? page.entries[pos - 1] : pages[index - 1]?.entries.at(-1);
      const hash = entry.oid.slice(0, 7);
      const blocked = !entry.singleParent ? 'revertParent' : reason;
      const labels = refs?.labels[entry.oid]?.join(', ');
      const detail = [entry.message, entry.author, date.format(entry.time), entry.oid, labels].filter(Boolean).join('\n');
      return <Fragment key={entry.oid}>
        {previous && day.format(previous.time) !== day.format(entry.time) &&
          <div className="history-note">{day.format(entry.time)}</div>}
        <div className="history-row">
          <CommitLine entry={entry} labels={labels} detail={detail}
            action={<IconButton label={t('revertTarget', { hash })} disabled={!!blocked}
              title={blocked && t(blocked)} loading={pending?.action === 'revertCommit' && pending.oid === entry.oid}
              onClick={() => confirm({ entry, page: index })}><Undo2 size={14} aria-hidden /></IconButton>}>
            {!entry.root && !entry.singleParent && <p className="history-note">{t('firstParentDiff')}</p>}
            <HistoryFiles {...view} id={project.id} history={status.history} target={entry.target}
              logPage={String(index)} label={hash} enabled={ready} />
          </CommitLine>
        </div>
      </Fragment>;
    }))}
    {query.error && <HistoryError message={query.error.message} retry={() => query.isFetchNextPageError ?
      query.fetchNextPage({ cancelRefetch: false }) : query.refetch()} />}
    {inProgress && <p role="status" className="history-note">{t('operationPending')}</p>}
    {!query.error && query.hasNextPage && <button className="history-line history-more" disabled={!ready || query.isFetching}
      aria-busy={query.isFetching} onClick={() => query.fetchNextPage({ cancelRefetch: false })}>
      {query.isFetchingNextPage && <Spinner size={14} />}{t('loadMoreCommits')}
    </button>}
    {target && <Modal title={t('revertTarget', { hash: target.entry.oid.slice(0, 7) })}
      description={t('revertHint', { project: project.name, branch: status.head })}
      closeLabel={t('close')} onDismiss={() => confirm(undefined)}>
      <p className="mb-3 break-words text-sm">{target.entry.subject}</p>
      {!canRevert && <p className="error mb-3 text-sm">{t(reason ?? 'staleGit')}</p>}
      <button className="action primary" disabled={!canRevert} onClick={() => {
        if (!canRevert) return;
        confirm(undefined);
        run({ action: 'revertCommit', oid: target.entry.oid, page: String(target.page), version: status.history });
      }}>{t('revertCommit')}</button>
    </Modal>}
  </>;
}

function CommitLine({ entry, labels, detail, action, children }: {
  entry: HistoryEntry; labels?: string; detail: string; action: React.ReactNode; children: React.ReactNode;
}) {
  const [expanded, expand] = useState(false);
  return <>
    <div className="history-line">
      <button className="history-summary" title={detail} aria-label={detail} aria-expanded={expanded}
        onClick={() => expand(!expanded)}>
        <ChevronDown size={13} aria-hidden />
        <CircleUserRound size={13} className="file-purple" aria-hidden />
        {labels && <span className="history-ref truncate">{labels}</span>}
        <span className="truncate">{entry.subject || entry.oid.slice(0, 7)}</span>
      </button>
      <span className="history-tools">{action}</span>
    </div>
    {expanded && children}
  </>;
}
