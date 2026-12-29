import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowUp, ChevronDown, CircleUserRound, Cloud, GitBranch, GitCommitHorizontal, GitCompare, RefreshCw, Undo2 } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { HistoryEntry, HistoryFile, HistoryPage, HistoryRefs, HistorySelection, Project } from '@twist/types';
import { IconButton, Loading, Modal, SelectMenu, Spinner, Tooltip } from '@twist/ui';
import { ChangeIcon } from './change-icon';
import { DirectoryRows, organize, type FolderState } from './change-files';
import { WorktreeSource, type SourceLink } from './worktree-source';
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
export function outgoingIds(tracking: Project['tracking'], refs?: Pick<HistoryRefs, 'upstream' | 'outgoing'>) {
  if (!tracking || tracking.upstream !== refs?.upstream || tracking.ahead !== refs.outgoing?.length) return;
  const ids = new Set(refs.outgoing);
  if (ids.size === tracking.ahead && refs.outgoing.every(id => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id))) return ids;
}

export function ComparisonPicker({ bases, value, disabled, choose, trigger, label, summary, custom }: {
  summary?: (target: string) => string; custom?: boolean;
  bases: (HistoryRefs['bases'][number] & { commit?: boolean })[]; label?: string; value: string; disabled: boolean; choose: (target: string) => void; trigger?: React.ReactElement;
}) {
  const { t } = useLocale();
  return <SelectMenu label={label ?? t('compareTarget')} value={value} disabled={disabled} onChange={choose} trigger={trigger}
    options={[
      ...(custom ? [{ value: 'custom', label: t('compareRevisions'), trailing: <GitCompare size={14} aria-hidden /> }] : []),
      ...bases.map(base => ({
        value: base.target, label: summary ? base.name + ' · ' + summary(base.target) : base.name,
        trailing: base.commit ? <GitCommitHorizontal size={14} aria-hidden /> : base.local ?
          <GitBranch size={14} aria-label={t('localBranch')} /> : <Cloud size={14} aria-label={t('remoteBranch')} />,
      })),
    ]} />;
}

export function OutgoingIcon() {
  const { t } = useLocale();
  return <ArrowUp size={14} className="accent shrink-0" role="img" aria-label={t('notPushed')} />;
}

export interface HistoryView {
  link?: SourceLink;
  selected?: HistorySelection;
  open: (next: HistorySelection) => void;
}
export interface HistoryFileProps extends HistoryView {
  id: number; history: string; target: string; logPage: string; label: string; enabled: boolean;
}

export function useHistoryFiles({ id, history, target, logPage, enabled }: Omit<HistoryFileProps, 'open'>) {
  return useQuery({
    queryKey: ['historyFiles', id, history, target, logPage], enabled,
    retry: false, gcTime: 0, networkMode: 'always', staleTime: Infinity,
    queryFn: ({ signal }) => workspaceRequest<HistoryFile[]>(routes.git, id,
      { action: 'viewHistoryFiles', history, target, logPage }, signal),
  });
}

export function HistoryFiles(props: HistoryFileProps) {
  const query = useHistoryFiles(props);
  return <HistoryFileList {...props} query={query} />;
}

export function HistoryFileList({ id, history, target, logPage, label, enabled, open, selected, link, query, tree, folders }: HistoryFileProps & {
  query: ReturnType<typeof useHistoryFiles>; tree?: boolean; folders?: FolderState;
}) {
  const { t } = useLocale();
  const active = useRef<HTMLDivElement>(null);
  const dir = useMemo(() => tree && query.data ? organize(query.data, true) : undefined, [tree, query.data]);
  useLayoutEffect(() => {
    if (tree !== undefined) active.current?.scrollIntoView({ block: 'nearest' });
  }, [tree, selected, query.data]);
  if (query.error) return <HistoryError message={query.error.message} retry={() => query.refetch()} />;
  if (!query.data) return <Loading compact label={t('loading')} />;
  if (!query.data.length) return <p className="history-note">{t('noDiff')}</p>;
  function row(file: HistoryFile) {
    const entry: HistorySelection = { kind: 'history', project: id, history, target, logPage, label, file: file.id, path: file.path };
    const title = file.old ? file.old + ' → ' + file.path : file.path;
    const name = file.path.split('/').at(-1)!;
    const current = selected?.project === id && selected.file === file.id;
    return <div key={file.id} className="history-line history-file" data-active={current} ref={current ? active : undefined}>
      <button className="history-summary" disabled={!enabled || file.blocked} aria-pressed={current}
        title={file.blocked ? t('protectedFile') : title} onClick={() => open(entry)}>
        <ChangeIcon name={name} /><span className="truncate flex-1">{tree ? name : title}</span>
        <span className="change-state" data-state={file.state}>{file.state}</span>
      </button>
      {link && !file.blocked && file.state !== 'D' && <span className="history-tools">
        <WorktreeSource link={link} id={id} path={file.path} history={entry} available={enabled} />
      </span>}
    </div>;
  }
  return <div className={dir ? 'change-tree' : 'history-children'}>
    {dir ? <DirectoryRows dir={dir} row={row} folders={folders} /> : query.data.map(row)}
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
  const [undo, preview] = useState<{ oid: string; version: string; projectVersion: string }>();
  const snapshot = useQuery({
    queryKey: ['undo', project.id, undo], enabled: !!undo, retry: false, gcTime: 0, staleTime: Infinity,
    networkMode: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: ({ signal }) => workspaceRequest<{ proof: string }>(routes.git, project.id, {
      action: 'viewUndo', ...undo!,
    }, signal),
  });
  const date = useMemo(() => new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'short', timeStyle: 'short',
  }), [i18n.language]);
  const day = useMemo(() => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }), [i18n.language]);
  const outgoing = useMemo(() => outgoingIds(project.tracking, refs), [project.tracking, refs]);
  if (!status) return null;
  const inProgress = query.data?.pages.at(-1)?.pending;
  const reason = status.head === '(detached)' ? 'detached' :
    editing || status.files.length ? 'revertDirty' : inProgress ? 'operationPending' :
    !ready || query.isError ? 'staleGit' : undefined;
  const undoError = editing ? 'branchDrafts' : status.files.length ? 'undoDirty' :
    undo?.version !== status.history || undo?.projectVersion !== project.version || undo?.oid !== entries[0]?.oid ?
      'staleGit' : reason ?? snapshot.error?.message;
  const canRevert = target && !reason && target.entry.singleParent &&
    query.data?.pages[target.page]?.entries.some(entry => entry.oid === target.entry.oid);
  return <>
    {query.isPending && ready && <Loading label={t('loading')} />}
    {query.isSuccess && !entries.length && <p className="history-note">{t('noCommits')}</p>}
    {query.data?.pages.map((page, index, pages) => page.entries.map((entry, pos) => {
      const previous = pos ? page.entries[pos - 1] : pages[index - 1]?.entries.at(-1);
      const hash = entry.oid.slice(0, 7);
      const blocked = !entry.singleParent ? 'revertParent' : reason;
      const labels = refs?.labels[entry.oid];
      return <Fragment key={entry.oid}>
        {previous && day.format(previous.time) !== day.format(entry.time) &&
          <div className="history-note">{day.format(entry.time)}</div>}
        <div className="history-row">
          <CommitLine entry={entry} labels={labels} time={date.format(entry.time)} outgoing={outgoing?.has(entry.oid)}
            action={<>
              {!index && !pos && entry.singleParent && <IconButton label={t('undoCommit')} disabled={!ready}
                loading={pending?.action === 'undoCommit'}
                onClick={() => preview({ oid: entry.oid, version: status.history, projectVersion: project.version })}>
                <Undo2 size={14} aria-hidden />
              </IconButton>}
              <IconButton label={t('revertTarget', { hash })} disabled={!!blocked}
                title={blocked && t(blocked)} loading={pending?.action === 'revertCommit' && pending.oid === entry.oid}
                onClick={() => confirm({ entry, page: index })}><GitCommitHorizontal size={14} aria-hidden /></IconButton>
            </>}>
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
    {undo && <Modal title={t('undoCommit')} closeLabel={t('close')} onDismiss={() => preview(undefined)}
      description={t('undoHint', { project: project.name, branch: status.head, hash: undo.oid.slice(0, 7) })}>
      <p className="mb-3 break-words text-sm">{entries[0]?.subject}</p>
      {undoError ? <p role="alert" className="error mb-3 text-sm">{t(undoError)}</p> :
        snapshot.isPending && <Loading compact label={t('loading')} />}
      <div className="flex flex-wrap gap-2">
        <button className="action" onClick={() => preview(undefined)}>{t('cancel')}</button>
        <button className="action primary" disabled={!!undoError || !snapshot.data} onClick={() => {
          if (undoError || !snapshot.data) return;
          preview(undefined);
          run({ action: 'undoCommit', ...undo, proof: snapshot.data.proof, verifyRemotes: '1' });
        }}>{t('undoConfirm')}</button>
      </div>
    </Modal>}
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

function CommitLine({ entry, labels, time, outgoing, action, children }: {
  outgoing?: boolean;
  entry: HistoryEntry; labels?: string[]; time: string; action: React.ReactNode; children: React.ReactNode;
}) {
  const [expanded, expand] = useState(false);
  const hash = entry.oid.slice(0, 7);
  const body = entry.message.startsWith(entry.subject) ? entry.message.slice(entry.subject.length).trim() : entry.message;
  return <>
    <div className="history-line">
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button className="history-summary" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            <ChevronDown size={13} aria-hidden />
            {outgoing ? <OutgoingIcon /> : <CircleUserRound size={13} className="file-purple" aria-hidden />}
            {!!labels?.length && <span className="history-ref truncate">{labels.join(', ')}</span>}
            <span className="truncate">{entry.subject || hash}</span>
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="bottom" align="start" sideOffset={6} collisionPadding={8} className="tip commit-tip custom-scrollbar">
            <strong>{entry.subject || hash}</strong>
            <span className="muted">{entry.author} · {time}</span>
            {body && <span className="whitespace-pre-wrap">{body}</span>}
            {!!labels?.length && <span className="flex flex-wrap gap-1">
              {labels.map(label => <span className="commit-badge" key={label}>{label}</span>)}
            </span>}
            <code className="select-text"><strong>{hash}</strong><span className="muted">{entry.oid.slice(7)}</span></code>
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
      <span className="history-tools">{action}</span>
    </div>
    {expanded && children}
  </>;
}
