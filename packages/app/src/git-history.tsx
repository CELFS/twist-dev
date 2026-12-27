import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, RefreshCw, Undo2 } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GitAction, GitStatus, HistoryEntry, HistoryPage, Project } from '@twist/types';
import { IconButton, Loading, Modal, Spinner } from '@twist/ui';

export function useCommitHistory(id: number | undefined, version: string | undefined, enabled: boolean) {
  const [expanded, expand] = useState(false);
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
  return { ready, expanded, expand, version, query, entries };
}

export type History = ReturnType<typeof useCommitHistory>;
interface HistoryProps {
  history: History; project: Project; status?: GitStatus; editing: boolean;
  pending?: GitAction; run: (action: GitAction) => void;
}

export function CommitHistory(props: HistoryProps) {
  const { t } = useLocale();
  const { expanded, expand, version } = props.history;
  return <section className="git-history">
    <button type="button" className="history-toggle" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      <ChevronDown size={14} aria-hidden />{t('commitHistory')}
    </button>
    {expanded && props.status && (version ? <HistoryList key={version} {...props} status={props.status} /> :
      <p className="error px-3" role="alert">{t('gitFailed')}</p>)}
  </section>;
}

function HistoryList({ history, project, status, editing, pending, run }: HistoryProps & { status: GitStatus }) {
  const { t, i18n } = useLocale();
  const { query, ready, entries } = history;
  const [target, confirm] = useState<{ entry: HistoryEntry; page: number }>();
  const date = useMemo(() => new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'short', timeStyle: 'short',
  }), [i18n.language]);
  const inProgress = query.data?.pages.at(-1)?.pending;
  const reason = status.head === '(detached)' ? 'detached' :
    editing || status.files.length ? 'revertDirty' : inProgress ? 'operationPending' :
    !ready || query.isError ? 'staleGit' : undefined;
  const canRevert = target && !reason && target.entry.singleParent &&
    query.data?.pages[target.page]?.entries.some(entry => entry.oid === target.entry.oid);
  return <div className="history-list custom-scrollbar">
    {query.isPending && ready && <Loading label={t('loading')} />}
    {query.isSuccess && !entries.length && <p className="muted p-1">{t('noCommits')}</p>}
    {query.data?.pages.map((page, index) => page.entries.map(entry => {
      const hash = entry.oid.slice(0, 7);
      const blocked = !entry.singleParent ? 'revertParent' : reason;
      return <div key={entry.oid} className="history-entry">
        <div className="flex items-center gap-1">
          <span className="flex-1 truncate" title={entry.message}>{entry.subject}</span>
          <IconButton label={t('revertTarget', { hash })} disabled={!!blocked}
            title={blocked && t(blocked)} loading={pending?.action === 'revertCommit' && pending.oid === entry.oid}
            onClick={() => confirm({ entry, page: index })}><Undo2 size={14} aria-hidden /></IconButton>
        </div>
        <div className="history-meta flex items-center gap-2">
          <code title={entry.oid}>{hash}</code>
          <span className="flex-1 truncate" title={entry.author}>{entry.author}</span>
          <time dateTime={new Date(entry.time).toISOString()}>{date.format(entry.time)}</time>
        </div>
      </div>;
    }))}
    {query.error && <p role="alert" className="error">{t(query.error.message)}</p>}
    {inProgress && <div className="flex items-center justify-between gap-1">
      <p role="status" className="muted">{t('operationPending')}</p>
      {!query.isError && <IconButton label={t('refresh')} disabled={!ready || query.isFetching}
        loading={query.isRefetching} onClick={() => void query.refetch()}><RefreshCw size={14} aria-hidden /></IconButton>}
    </div>}
    {(query.isError || query.hasNextPage) && <button className="action" disabled={!ready || query.isFetching}
      aria-busy={query.isFetching} onClick={() => {
        if (query.isError && !query.isFetchNextPageError) void query.refetch();
        else void query.fetchNextPage({ cancelRefetch: false });
      }}>
      {(query.isFetchingNextPage || query.isError && query.isFetching) && <Spinner size={14} />}
      {t(query.isError ? 'refresh' : 'olderCommits')}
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
  </div>;
}
