import { useEffect, useMemo, useState } from 'react';
import { useMutation, useMutationState, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, CloudUpload, GitGraph, Minus, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, GitAction, GitStatus, Project } from '@twist/types';
import { IconButton, Loading, Modal, SelectMenu, Spinner } from '@twist/ui';
import { useLiveRead } from './live';
import { ChangeFiles, ChangeViewButton, type ChangeActions } from './change-files';
import { useCommitHistory } from './git-history';
import { useCommitMessage } from './commit-message';
import { DirectionButton, trackedAction, type Direction } from './git-directions';

export interface DiffSelection { kind: 'diff'; draft: string; side: ChangeSide; path: string }

export function resolveDiff(status: GitStatus, selection: DiffSelection) {
  if (selection.draft !== status.draft) return;
  const matches = status.files.filter(f => f.path === selection.path);
  const file = matches.find(f => f[selection.side]) ?? matches[0];
  if (!file) return;
  const side: ChangeSide = file[selection.side] ? selection.side : file.conflict ? 'conflict' : file.staged ? 'staged' : 'changes';
  return { file, side };
}

const gitKey = (id?: number) => ['git', id];

const writes = ['git-write'];

export const progressLabels = {
  switchBranch: 'switchingBranch', undoCommit: 'undoingCommit',
  commitStaged: 'committing', pushBranch: 'pushing', pullBranch: 'pulling', fetchRemote: 'fetchingRemote', publishBranch: 'publishing',
};

function progressOf(write?: Write): Project['gitProgress'] {
  const action = write?.action;
  if (action?.action === 'commitStaged' || action?.action === 'switchBranch' || action?.action === 'undoCommit') return { action: action.action };
  if (action && 'remote' in action) return { action: action.action, remote: action.remote, sync: !!write?.sync };
}

export function useGitWrites() {
  const pending = useMutationState({
    filters: { mutationKey: writes, status: 'pending' },
    select: item => item.state.variables as Write,
  });
  return new Map(pending.map(item => [item.id, progressOf(item)]));
}
interface Write {
  id: number; family: number; action?: GitAction; draft: string; sync: boolean;
  tracked?: { project: Project; direction: Direction };
}

function gitQuery(client: QueryClient, id: number) {
  const queryKey = gitKey(id);
  return {
    queryKey, retry: false, networkMode: 'always' as const, gcTime: 0,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const previous = client.getQueryData<GitStatus>(queryKey);
      const request: Record<string, string> = { action: 'viewChanges' };
      if (previous && previous.remote !== null) request.version = previous.version;
      const result = await workspaceRequest<GitStatus>(routes.git, id, request, signal);
      return previous && request.version === result.version ? previous : result;
    },
  };
}

export function useGit(project: Project | undefined, visible: boolean, footer = false,
  restoreMessage?: (key: string, message: string, owner: number) => void) {
  const client = useQueryClient();
  const id = project?.id;
  const family = project?.parent ?? id;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [remotes, choose] = useState<Record<string, string>>({});
  const [owners, setOwners] = useState<Record<string, number>>({});
  const [tree, setTree] = useState(true);
  const active = useMutationState({
    filters: { mutationKey: writes, status: 'pending' },
    select: item => item.state.variables as Write,
  }).find(item => item.family === family);
  const operation = active?.id === id ? active : undefined;
  const busy = !!active || !!project?.gitBusy;
  const enabled = !!id && (visible || footer) && project?.state !== 'missing';
  const query = useQuery({ ...gitQuery(client, id!), enabled: false });
  const [errors, setErrors] = useState<Record<number, string>>({});
  function restore(key: string, message: string, owner?: number) {
    if (owner) setOwners(old => ({ ...old, [key]: owner }));
    setDrafts(old => old[key] ? old : { ...old, [key]: message });
  }
  const mutation = useMutation({
    mutationKey: writes, networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: async ({ id, action, sync, tracked }: Write) => {
      await client.cancelQueries({ queryKey: gitKey(id) });
      // Collapsed repositories and project rows only read the target on an explicit click.
      if (tracked) {
        const fresh = await client.fetchQuery(gitQuery(client, id));
        const request = trackedAction(tracked.project, fresh, tracked.direction);
        if (typeof request === 'string') throw new Error(request);
        action = request;
      }
      if (!action) throw new Error('staleGit');
      if (action.action === 'undoCommit') {
        const { oid, version, projectVersion } = action;
        const { proof } = await workspaceRequest<{ proof: string }>(routes.git, id, {
          action: 'viewUndo', oid, version, projectVersion,
        });
        return workspaceRequest<{ message: string }>(routes.git, id, { ...action, proof, verifyRemotes: '1' });
      }
      return workspaceRequest<{ message?: string }>(routes.git, id, sync ? { ...action, sync: '1' } : action);
    },
    onSuccess: (result, { action, draft, id }) => {
      if (action?.action === 'undoCommit' && result?.message) {
        (restoreMessage ?? restore)(draft, result.message, id);
      }
      if (action?.action === 'commitStaged') {
        setDrafts(old => old[draft] === action.message ? { ...old, [draft]: '' } : old);
      }
    },
    onSettled: async (_, error, { id }) => {
      if (error) setErrors(old => ({ ...old, [id]: error.message }));
      // A fast mutation may settle before React renders the busy state.
      // Always await a fresh read, even if the panel is hidden or the write failed.
      await client.cancelQueries({ queryKey: gitKey(id) });
      await client.fetchQuery(gitQuery(client, id)).catch(() => {});
    },
  });
  const writing = () => client.isMutating({
    mutationKey: writes, predicate: item => (item.state.variables as Write).family === family,
  }) > 0;
  const live = enabled && (!busy || operation);
  const revision = [visible, project?.branch, project?.commit, project?.tracking, project?.changeCounts];
  useLiveRead(live ? id : undefined, JSON.stringify(revision), async signal => {
    if (!id || writing()) return;
    const queryKey = gitKey(id);
    if (client.isFetching({ queryKey })) await client.cancelQueries({ queryKey });
    if (signal.aborted || writing()) return;
    await client.fetchQuery(gitQuery(client, id)).catch(() => {});
  }, visible);
  const status = query.data;
  const draft = status?.draft;
  return {
    project, enabled, status, busy, operation, tree, setTree,
    progress: progressOf(operation) ?? project?.gitProgress,
    refresh: () => {
      if (!enabled || busy || writing()) return;
      setErrors(old => ({ ...old, [id]: '' }));
      return query.refetch();
    },
    remoteName: draft && remotes[draft],
    setRemote(name: string) { if (draft) choose(old => ({ ...old, [draft]: name })); },
    draftFor: (project: number) => Object.keys(drafts).some(key => owners[key] === project && drafts[key]),
    restore,
    stale: query.isError,
    hasDrafts: Object.values(drafts).some(Boolean),
    error: query.error?.message ?? (id && errors[id]),
    message: draft ? drafts[draft] ?? '' : '',
    edit: (message: string) => {
      if (!draft || !id) return;
      if (owners[draft] !== id) setOwners(old => ({ ...old, [draft]: id }));
      setDrafts(old => ({ ...old, [draft]: message }));
    },
    run: (action: GitAction, sync = false) => {
      if (!enabled || !family || !draft || query.isError || busy || writing()) return;
      setErrors(old => ({ ...old, [id]: '' }));
      mutation.mutate({ id, family, draft, action, sync });
    },
    runTracked(direction: Direction) {
      if (!project || !id || !family || busy || writing() || project.state === 'missing') return;
      setErrors(old => ({ ...old, [id]: '' }));
      if (!enabled) {
        mutation.mutate({ id, family, draft: '', sync: false, tracked: { project, direction } });
        return;
      }
      if (!status || query.isError) return;
      const action = trackedAction(project, status, direction);
      if (typeof action !== 'string') mutation.mutate({ id, family, draft: status.draft, action, sync: false });
    },
  };
}

export const sideLabel = { conflict: 'conflicts', staged: 'stagedChanges', changes: 'changes' } as const;
export type Git = ReturnType<typeof useGit>;

function Group({ side, status, selected, open, ...actions }: ChangeActions & {
  side: ChangeSide; status: GitStatus; selected?: DiffSelection;
  open: (diff: DiffSelection) => void;
}) {
  const { t } = useLocale();
  const { disabled, run } = actions;
  const [expanded, expand] = useState(true);
  const files = useMemo(() => status.files.filter(f => f[side]), [status.files, side]);
  const count = files.filter(f => f.version).length;
  const stage = side === 'changes';
  const Icon = stage ? Plus : Minus;
  if (side === 'conflict' && !files.length) return null;
  return <section className="change-group">
    <div className="change-title">
      <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <ChevronDown size={14} aria-hidden /><span className="truncate">{t(sideLabel[side])}</span>
        <span className="change-group-count">{files.length}</span>
      </button>
      {stage && <IconButton label={t('restoreGroup')} loading={actions.pending?.action === 'restoreGroup'}
        disabled={disabled || !files.some(file => file.restorable)}
        onClick={() => actions.restore()}><Undo2 size={15} /></IconButton>}
      {side !== 'conflict' && <IconButton label={t(stage ? 'stageAll' : 'unstageAll', { count })}
        loading={actions.pending?.action === (stage ? 'stageGroup' : 'unstageGroup')}
        disabled={disabled || !count} onClick={() => run({
          action: stage ? 'stageGroup' : 'unstageGroup', side, version: status.version,
        })}><Icon size={15} /></IconButton>}
    </div>
    <div hidden={!expanded} className={actions.tree && side !== 'conflict' ? 'change-tree' : undefined}>
      <ChangeFiles {...actions} files={files} side={side} version={status.version}
        selected={selected?.side === side ? selected.path : undefined}
        open={path => open({ kind: 'diff', draft: status.draft, side, path })} />
    </div>
  </section>;
}

type RemoteAction = Extract<GitAction, { remote: string }>;
const remoteIcons = { fetchRemote: RefreshCw, publishBranch: CloudUpload };

export function PublishConfirmation({ branch, remote, project, allowed, dismiss, publish }: {
  branch: string; remote: string; project?: Project; allowed: boolean; dismiss: () => void; publish: () => void;
}) {
  const { t } = useLocale();
  return <Modal title={t('publishBranch')} description={t('pushHint', { branch, remote })}
    closeLabel={t('close')} onDismiss={dismiss}>
    {project && <p className="mb-3 break-words text-sm">{project.name} · {project.path}</p>}
    <button className="action primary" disabled={!allowed} onClick={() => {
      if (!allowed) return;
      dismiss();
      publish();
    }}>{t('publishBranch')}</button>
  </Modal>;
}

export function remoteControls({ project, status, remoteName: remote, busy, stale }: Git, drafts: boolean) {
  const targets = status?.remote?.targets ?? [];
  const target = targets.find(r => r.name === remote) ?? targets.find(r => r.upstream) ?? targets[0];
  const actions: RemoteAction['action'][] = !target?.version ? [] :
    target.upstream ? ['fetchRemote', 'pullBranch', 'pushBranch'] :
    status?.remote?.unpublished && target.publish ? ['publishBranch'] : ['fetchRemote'];
  const counts = !stale && target?.upstream ? target.counts : undefined;
  const pending = counts && (counts.ahead || counts.behind) ? counts : undefined;
  const diverged = !!pending?.ahead && !!pending.behind;
  const syncAction: 'pushBranch' | 'pullBranch' | undefined = !pending || diverged ? undefined : pending.ahead ? 'pushBranch' : 'pullBranch';
  const disabled = busy || stale;
  function blocked(action: RemoteAction['action']) {
    if (disabled || !actions.includes(action) || !project || !status || !project.branch ||
      project.branch !== status.head || project.commit !== status.hash) return true;
    if (action === 'fetchRemote') return false;
    if (action === 'publishBranch') return !!project.tracking || status.files.some(file => file.conflict);
    const resolved = trackedAction(project, status, action);
    return (action === 'pullBranch' && drafts) || typeof resolved === 'string' || resolved.remote !== target?.name;
  }
  return { targets, target, actions, counts, pending, diverged, syncAction, disabled, blocked };
}

export function useRestoreChanges(git: Git, editingPaths: string[]) {
  const { t } = useLocale();
  const { status, run } = git;
  const disabled = !git.enabled || git.busy || git.stale;
  const [restore, setRestore] = useState<{
    project: number; action: Extract<GitAction, { action: 'restoreFile' | 'restoreGroup' }>; files: Change[];
  }>();
  useEffect(() => {
    if (restore && restore.project !== git.project?.id) setRestore(undefined);
  }, [git.project?.id, restore]);
  function confirmRestore(file?: Change) {
    if (!status || !git.project || disabled) return;
    const files = status.files.filter(item => item.restorable && (!file || item.id === file.id));
    if (!files.length) return;
    const snapshot = { side: 'changes' as const, version: status.version, projectVersion: git.project.version };
    setRestore({ project: git.project.id, files, action: file ? { ...snapshot, action: 'restoreFile', file: file.id } :
      { ...snapshot, action: 'restoreGroup' } });
  }
  const editing = restore?.files.some(file => editingPaths.includes(file.path));
  const canRestore = restore && !disabled && !editing && status?.version === restore.action.version &&
    git.project?.version === restore.action.projectVersion;
  const dialog = restore && status && git.project?.id === restore.project &&
    <Modal title={t(restore.action.action)} description={t('restoreFileHint', { count: restore.files.length })}
      closeLabel={t('close')} onDismiss={() => setRestore(undefined)}>
      <p className="mb-1 break-all text-sm">{git.project.path} · {status.head}</p>
      <ul className="custom-scrollbar mb-3 max-h-[35dvh] overflow-auto break-all text-sm">
        {restore.files.map(file => <li key={file.id}>{file.path}</li>)}
      </ul>
      {!canRestore && <p className="error mb-3 text-sm">{t(editing ? 'restoreDrafts' : 'staleGit')}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="action" autoFocus onClick={() => setRestore(undefined)}>{t('cancel')}</button>
        <button type="button" className="action error" disabled={!canRestore} onClick={() => {
          if (!canRestore) return;
          setRestore(undefined);
          run(restore.action);
        }}>{t(restore.action.action)}</button>
      </div>
    </Modal>;
  return { confirmRestore, dialog };
}

interface PanelProps {
  confirmRestore: ChangeActions['restore'];
  git: Git; selected?: DiffSelection; open: (diff: DiffSelection) => void;
  drafts: boolean;
  graph: () => void; openFile: (path: string) => void; editingPaths?: string[];
}

export function GitPanel({ git, selected, open, openFile, editingPaths, graph, drafts, confirmRestore }: PanelProps) {
  const history = useCommitHistory(git.project?.id, git.status?.history, git.enabled && !git.busy && !git.stale);
  const { t } = useLocale();
  const { setRemote } = git;
  const [request, setConfirm] = useState<RemoteAction>();
  const { status, run, error, operation } = git;
  const action = operation?.action;
  const [expanded, expand] = useState(false);
  const progress = git.progress;
  const remoteWrite = progress && 'remote' in progress ? progress : undefined;
  const { targets, target, actions, counts, pending, diverged, syncAction, disabled, blocked } = remoteControls(git, drafts);
  const incoming = pending && t('incomingCommits', { count: pending.behind });
  const outgoing = pending && t('outgoingCommits', { count: pending.ahead });
  function runRemote(action: RemoteAction['action'], sync = false) {
    if (!target?.version || blocked(action)) return;
    const request = { action, remote: target.name, version: target.version };
    if (action === 'publishBranch') setConfirm(request);
    else run(request, sync);
  }
  const canConfirm = request && !blocked(request.action) && request.remote === target?.name &&
    request.version === target.version;
  const input = useCommitMessage(history, git.message, git.edit);
  const canCommit = !disabled && !input.loading && status?.commit && input.value.trim();
  return <div className="source-panel git-changes custom-scrollbar">
    <div className="source-tools">
      <strong className="flex min-w-0 items-center gap-1">
        {remoteWrite && remoteWrite.remote !== target?.name && <Spinner size={13} />}
        <span className="truncate" title={status?.head}>{status?.head}</span>
      </strong>
      <small className="muted">{status?.hash}</small>
      <IconButton label={t('commitGraph')} onClick={graph} disabled={!status?.history}>
        <GitGraph size={15} />
      </IconButton>
      <ChangeViewButton tree={git.tree} setTree={git.setTree} />
    </div>
    {error && <p role="alert" className="error">{t(error)}</p>}
    {!status && !error && <Loading label={t('loading')} />}
    {status && <>
      {target && <div className="remote-tools">
        <SelectMenu label={t('remote')} value={target.name} disabled={disabled} onChange={setRemote}
          options={targets.map(r => ({ label: r.name, value: r.name }))} />
        {actions.map(name => {
          const count = name === 'pullBranch' ? counts?.behind : name === 'pushBranch' ? counts?.ahead : undefined;
          const label = count === undefined ? t(name) : [t(name), count, target.name + '/' + target.upstream].join(' · ');
          if (name === 'pullBranch' || name === 'pushBranch') return <DirectionButton key={name} action={name}
            label={label} count={count || undefined} disabled={blocked(name)}
            run={() => runRemote(name)} loading={remoteWrite?.action === name && remoteWrite.remote === target.name} />;
          const Icon = remoteIcons[name];
          return <IconButton key={name} label={label} disabled={blocked(name)} onClick={() => runRemote(name)}
            loading={remoteWrite?.action === name && remoteWrite.remote === target.name}>
            <Icon size={15} aria-hidden />
          </IconButton>;
        })}
      </div>}
      {status.files.some(file => file.conflict) && <p className="error" role="status">{t('gitConflictHint')}</p>}
      {target?.upstream && !target.counts && !error && <p className="error" role="status">{t('noUpstream')}</p>}
      {diverged && error !== 'diverged' && <p className="error" role="status">{t('diverged')}</p>}
      <form onSubmit={e => {
        e.preventDefault();
        if (canCommit) run({ action: 'commitStaged', message: input.value, version: status.commit! });
      }}>
        <div className="commit-field">
          <textarea className="custom-scrollbar" aria-label={t('commitMessage')} placeholder={t('commitMessage')}
            readOnly={progress?.action === 'switchBranch' || progress?.action === 'undoCommit'} rows={1} {...input.props} />
          <IconButton label={t(expanded ? 'collapseCommit' : 'expandCommit')} aria-expanded={expanded}
            onClick={() => expand(!expanded)}><ChevronDown size={15} /></IconButton>
        </div>
        {input.loading && <Loading label={t('loading')} compact />}
        {history.query.error && <p role="alert" className="error">{t(history.query.error.message)}</p>}
        {progress ?
          <button type="button" className="action primary" disabled aria-busy="true">
            <Spinner size={14} />{t(progressLabels[progress.action])}
          </button> : pending && !status.files.length ?
          <button type="button" className="action primary" disabled={!syncAction || blocked(syncAction)}
            onClick={() => syncAction && runRemote(syncAction, true)}>
            <RefreshCw size={14} aria-hidden />
            {t('syncChanges', { changes: [pending?.behind && incoming, pending?.ahead && outgoing].filter(Boolean).join(' ') })}
          </button> :
          <button type="submit" className="action primary" disabled={!canCommit}>
            <Check size={14} />{t('commitStaged')}
          </button>}
      </form>
      {(['conflict', 'staged', 'changes'] as const).map(side => <Group key={side} side={side}
        tree={git.tree} editingPaths={editingPaths} openFile={openFile} restore={confirmRestore} pending={action}
        status={status} disabled={disabled} selected={selected} open={open} run={run} />)}
      {request && <PublishConfirmation branch={status.head} remote={request.remote} allowed={!!canConfirm}
        dismiss={() => setConfirm(undefined)} publish={() => run(request)} />}
    </>}
  </div>;
}
