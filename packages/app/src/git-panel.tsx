import { RebaseControls } from './git-conflict';
import { Disclosure } from './disclosure';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useMutation, useMutationState, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, CloudUpload, GitGraph, Minus, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { reportGitError, runGitWrite, readGit, refreshGit } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, GitAction, GitStatus, Project } from '@twist/types';
import { IconButton, Loading, Modal, SelectMenu, Spinner } from '@twist/ui';
import { useLiveRead } from './live';
import { ChangeFiles, ChangeViewButton, type ChangeActions } from './change-files';
import { DiscardDialog } from './discard-dialog';
import { useCommitHistory } from './git-history';
import { useGitRemote } from './git-remote';
import { GitHubPublish } from './github-publish';
import { useCommitMessage } from './commit-message';
import { DirectionButton, trackedAction, useRebasePrompt, type Direction } from './git-directions';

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
  createBranch: 'graphCreating', mergeBranch: 'graphMerging', stashChanges: 'graphStashing',
  renameBranch: 'graphRenaming', deleteBranch: 'graphDeleting', switchBranch: 'switchingBranch', undoCommit: 'undoingCommit',
  commitStaged: 'committing', pushBranch: 'pushing', pullBranch: 'pulling', pullRebase: 'rebasing',
  fetchRemote: 'fetchingRemote', publishBranch: 'publishing', publishGitHub: 'publishing',
};

function progressOf(write?: Write): Project['gitProgress'] {
  const action = write?.action;
  if (action?.action === 'publishGitHub') return { action: action.action };
  if (action?.action === 'renameBranch' || action?.action === 'deleteBranch' ||
    action?.action === 'createBranch' || action?.action === 'mergeBranch' || action?.action === 'stashChanges')
    return { action: action.action };
  if (action?.action === 'commitStaged' || action?.action === 'switchBranch' || action?.action === 'undoCommit') return { action: action.action };
  if (action && 'remote' in action) return { action: action.action, remote: action.remote };
}

export function useGitWrites() {
  const pending = useMutationState({
    filters: { mutationKey: writes, status: 'pending' },
    select: item => item.state.variables as Write,
  });
  return new Map(pending.map(item => [item.id, progressOf(item)]));
}
interface Write {
  id: number; family: number; action?: GitAction; draft: string;
  tracked?: { project: Project; direction: Direction };
}

function gitQuery(client: QueryClient, id: number) {
  const queryKey = gitKey(id);
  return {
    queryKey, retry: false, networkMode: 'always' as const, gcTime: 0,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const previous = client.getQueryData<GitStatus>(queryKey);
      const request: Record<string, string> = { action: 'viewChanges' };
      if (previous && previous.remote !== null) request.version = previous.revision ?? previous.version;
      const result = await readGit<GitStatus>(id, request, signal);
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
  const [outcome, report] = useState<{ id: number; restored: number; total: number; incomplete?: boolean }>();
  function restore(key: string, message: string, owner?: number) {
    if (owner) setOwners(old => ({ ...old, [key]: owner }));
    setDrafts(old => old[key] ? old : { ...old, [key]: message });
  }
  const mutation = useMutation({
    mutationKey: writes, networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: async ({ id, action, tracked }: Write) => {
      const name = tracked?.direction ?? action?.action;
      const title = name && Object.hasOwn(progressLabels, name) ? progressLabels[name as keyof typeof progressLabels] :
        name === 'continueRebase' || name === 'abortRebase' || name === 'revertCommit' ? name : undefined;
      const target = tracked?.project.tracking?.upstream ?? (action && 'remote' in action ? action.remote :
        action?.action === 'publishGitHub' ? action.login + '/' + action.name : project?.branch);
      return runGitWrite(id, title, target, async send => {
        await client.cancelQueries({ queryKey: gitKey(id) });
        // Collapsed repositories and project rows only read the target on an explicit click.
        if (tracked) {
          const fresh = await send<GitStatus>({ action: 'viewChanges' });
          const request = trackedAction(tracked.project, fresh, tracked.direction);
          if (typeof request === 'string') throw new Error(request);
          action = request;
        }
        if (!action) throw new Error('staleGit');
        if (action.action === 'undoCommit') {
          const { oid, version, projectVersion } = action;
          const { proof } = await send<{ proof: string }>({
            action: 'viewUndo', oid, version, projectVersion,
          });
          return send<{ message: string }>({ ...action, proof, verifyRemotes: '1' });
        }
        return send<{ message?: string; refId?: string; restored?: number; total?: number; incomplete?: boolean }>(action);
      });
    },
    onSuccess: (result, { action, draft, id }) => {
      if ('restored' in result && result.restored && result.total) {
        report({ id, restored: result.restored, total: result.total, incomplete: result.incomplete });
      }
      if (action?.action === 'undoCommit' && result?.message) {
        (restoreMessage ?? restore)(draft, result.message, id);
      }
      if (action?.action === 'renameBranch' || action?.action === 'deleteBranch') {
        for (const key of ['graph', 'branches', 'historyRefs']) void client.invalidateQueries({ queryKey: [key, id] });
      }
      if (action?.action === 'commitStaged') {
        setDrafts(old => old[draft] === action.message ? { ...old, [draft]: '' } : old);
      }
    },
    onSettled: async (_, error, { id }) => {
      if (error) reportGitError(id, error);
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
    refresh: (...related: Promise<{ error: Error | null }>[]) => {
      if (!enabled || busy || writing()) return;
      return refreshGit(id, query.refetch(), ...related);
    },
    remoteName: draft && remotes[draft],
    setRemote(name: string) { if (draft) choose(old => ({ ...old, [draft]: name })); },
    draftFor: (project: number) => Object.keys(drafts).some(key => owners[key] === project && drafts[key]),
    restore,
    stale: query.isError,
    readError: query.error?.message,
    hasDrafts: Object.values(drafts).some(Boolean),
    message: draft ? drafts[draft] ?? '' : '',
    edit: (message: string) => {
      if (!draft || !id) return;
      if (owners[draft] !== id) setOwners(old => ({ ...old, [draft]: id }));
      setDrafts(old => ({ ...old, [draft]: message }));
    },
    outcome: outcome?.id === id ? outcome : undefined,
    runTracked(direction: Direction) {
      if (!project || !id || !family || project.git?.scoped || project.state === 'missing' || busy || writing()) return;
      report(undefined);
      mutation.mutate({ id, family, draft: '', tracked: { project, direction } });
    },
    run: (action: GitAction, onSuccess?: (result: { refId?: string; message?: string }) => void) => {
      if (project?.git?.scoped || !enabled || !family || !draft || query.isError || busy || writing()) return;
      report(undefined);
      mutation.mutate({ id, family, draft, action }, { onSuccess });
    },
  };
}

export const sideLabel = { conflict: 'conflicts', staged: 'stagedChanges', changes: 'changes' } as const;
export type Git = ReturnType<typeof useGit>;

function Group({ side, project, status, selected, open, readOnly, ...actions }: ChangeActions & {
  project: number; side: ChangeSide; status: GitStatus; selected?: DiffSelection; readOnly?: boolean;
  open: (diff: DiffSelection) => void;
}) {
  const { t } = useLocale();
  const { disabled, run } = actions;
  const [expanded, expand] = useState(true);
  const path = selected?.side === side ? selected.path : undefined;
  useLayoutEffect(() => { if (path) expand(true); }, [path]);
  const files = useMemo(() => status.files.filter(f => f[side]), [status.files, side]);
  const stage = side === 'changes';
  const count = files.filter(f => stage ? f.version : f.unstage).length;
  const Icon = stage ? Plus : Minus;
  if (side === 'conflict' && !files.length) return null;
  return <section className="change-group">
    <div className="change-title">
      <button type="button" aria-expanded={expanded} aria-label={t(sideLabel[side]) + ' · ' + files.length}
        onClick={() => expand(!expanded)}>
        <ChevronDown size={14} aria-hidden /><span className="truncate">{t(sideLabel[side])}</span>
      </button>
      {!readOnly && stage && <IconButton label={t('restoreGroup')} loading={actions.pending?.action === 'restoreGroup'}
        disabled={disabled || !files.some(file => file.restorable || file.trash)}
        onClick={() => actions.restore()}><Undo2 size={15} /></IconButton>}
      {!readOnly && side !== 'conflict' && <IconButton label={t(stage ? 'stageAll' : 'unstageAll', { count })}
        loading={actions.pending?.action === (stage ? 'stageGroup' : 'unstageGroup')}
        disabled={disabled || !count} onClick={() => run({
          action: stage ? 'stageGroup' : 'unstageGroup', side, version: status.version,
        })}><Icon size={15} /></IconButton>}
      <span className="change-group-count" aria-hidden>{files.length}</span>
    </div>
    <Disclosure open={expanded} keep className={actions.tree && side !== 'conflict' ? 'change-tree' : undefined}>
      <ChangeFiles project={project} {...actions} readOnly={readOnly} files={files} side={side} version={status.version}
        all={status.files} selected={expanded ? path : undefined}
        jump={(side, path) => open({ kind: 'diff', draft: status.draft, side, path })}
        open={path => open({ kind: 'diff', draft: status.draft, side, path })} />
    </Disclosure>
  </section>;
}

type RemoteAction = Extract<GitAction, { remote: string }>;

function PushConfirmation({ branch, project, allowed, dismiss, push, destination }: {
  destination: string; branch: string; project?: Project; allowed: boolean; dismiss: () => void; push: () => void;
}) {
  const { t } = useLocale();
  const label = t('pushBranch');
  return <Modal title={label} description={t('pushHint', { branch, remote: destination })}
    closeLabel={t('close')} onDismiss={dismiss}>
    {project && <p className="mb-3 break-words text-sm">{project.name} · {project.path}</p>}
    <button className="action primary" disabled={!allowed} onClick={() => {
      if (!allowed) return;
      dismiss();
      push();
    }}>{label}</button>
  </Modal>;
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
    const files = status.files.filter(item => (item.restorable || item.trash) && (!file || item.id === file.id));
    if (!files.length) return;
    const trashCount = files.filter(item => item.trash).length;
    const snapshot = { side: 'changes' as const, version: status.version, projectVersion: git.project.version,
      ...(trashCount ? { trashCount: String(trashCount) } : {}) };
    setRestore({ project: git.project.id, files, action: file ? { ...snapshot, action: 'restoreFile', file: file.id } :
      { ...snapshot, action: 'restoreGroup' } });
  }
  const editing = restore?.files.some(file => editingPaths.includes(file.path));
  const canRestore = restore && !disabled && !editing && status?.version === restore.action.version &&
    git.project?.version === restore.action.projectVersion;
  const dialog = restore && status && git.project?.id === restore.project &&
    <DiscardDialog files={restore.files} project={git.project.path} branch={status.head}
      error={canRestore ? undefined : t(editing ? 'restoreDrafts' : 'staleGit')}
      dismiss={() => setRestore(undefined)} confirm={() => {
        if (!canRestore) return;
        setRestore(undefined);
        run(restore.action);
      }} />;
  return { confirmRestore, dialog };
}

interface PanelProps {
  resolve: (file: Change) => void;
  openRoot?: () => void;
  confirmRestore: ChangeActions['restore'];
  git: Git; selected?: DiffSelection; open: (diff: DiffSelection) => void;
  drafts: boolean;
  graph: () => void; openFile: (path: string) => void; editingPaths?: string[];
}

export function GitPanel({ git, resolve, openRoot, selected, open, openFile, editingPaths, graph, drafts, confirmRestore }: PanelProps) {
  const scope = git.project?.git;
  const history = useCommitHistory(git.project?.id, git.status?.history, !scope?.scoped && git.enabled && !git.busy && !git.stale);
  const { t } = useLocale();
  const { setRemote } = git;
  const [request, setConfirm] = useState<{ remote: string; version: string; destination: string; branch: string }>();
  const { status, run, operation } = git;
  const action = operation?.action;
  const [expanded, expand] = useState(false);
  const progress = git.progress;
  const remoteWrite = progress && 'remote' in progress ? progress : undefined;
  const staged = status?.files.filter(file => file.staged) ?? [];
  const project = git.project;
  const { targets, target, disabled, stale, destination, pullCount, pushCount, fetched, canPull, canPush,
    canPublish, pending, sameTarget, syncAction, pullLabel, pushLabel, remoteIssue, pullDiverged, canRebase, upstreamName } = useGitRemote(git, drafts);
  const rebase = useRebasePrompt(project, upstreamName, target?.version, canRebase, () => runRemote('pullRebase'));
  function runRemote(action: RemoteAction['action']) {
    if (!target?.version || stale || !status) return;
    const next = { action, remote: target.name, version: target.version };
    if (action === 'pushBranch' && !sameTarget) {
      if (destination && canPush) setConfirm({ ...next, branch: status.head, destination });
    } else run(next);
  }
  const publish = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (canPublish && event.detail <= 1) runRemote('publishBranch');
  };
  const canConfirm = request && canPush && request.remote === target?.name &&
    request.version === target.version && request.destination === destination;
  const input = useCommitMessage(history, git.message, git.edit);
  const canCommit = !stale && !input.composing && !input.loading && status?.commit && input.value.trim();
  const github = !scope?.scoped && project && status?.remote?.targets.length === 0 && !progress &&
    <GitHubPublish key={JSON.stringify([project.id, project.version, status.history])} project={project} status={status}
      disabled={stale || !git.enabled || status.files.some(file => file.conflict)} run={run} />;
  return <div className="source-panel git-changes custom-scrollbar">
    <div className="source-tools">
      <strong className="flex min-w-0 items-center gap-1">
        {remoteWrite && remoteWrite.remote !== target?.name && <Spinner size={13} />}
        <span className="truncate" title={status?.head}>{status?.head}</span>
      </strong>
      <small className="muted">{status?.hash}</small>
      {!scope?.scoped && <IconButton label={t('commitGraph')} onClick={graph} disabled={!status?.history}>
        <GitGraph size={15} />
      </IconButton>}
      <ChangeViewButton tree={git.tree} setTree={git.setTree} />
    </div>
    {scope?.scoped && <div className="muted text-xs break-words">
      <p>{t(scope.linked ? 'linkedRoot' : 'gitRoot')} · {scope.root}</p>
      <p>{t('scopedChanges')} {t('gitRootRequired')}</p>
      {openRoot ? <button type="button" className="action" onClick={openRoot}>{t('openGitRoot')}</button> :
        <p>{t('addGitRoot')}</p>}
    </div>}
    {git.readError && <p className="error break-words" role="status">{t(git.readError)}</p>}
    {git.outcome && <p className={git.outcome.incomplete ? 'error' : 'muted'} role="status">
      {t(git.outcome.incomplete ? 'restoreIncomplete' : 'restoreDone', { restored: git.outcome.restored, total: git.outcome.total })}
    </p>}
    {!status && !git.stale && <Loading label={t('loading')} />}
    {status && <>
      {!scope?.scoped && target && <div className="remote-tools">
        <SelectMenu label={t('remote')} value={target.name} disabled={disabled} onChange={setRemote}
          options={targets.map(r => ({ label: r.name, value: r.name }))} />
        <IconButton tipClassName="git-tip" label={[t('fetchRemote'), target.name, fetched].join(' · ')}
          aria-disabled={stale || !target.version} loading={remoteWrite?.action === 'fetchRemote' && remoteWrite.remote === target.name}
          onClick={() => runRemote('fetchRemote')}><RefreshCw size={15} aria-hidden /></IconButton>
        {target.publish ? <IconButton tipClassName="git-tip" label={t('publishTo', { branch: status.head, remote: target.name })}
          aria-disabled={!canPublish} onClick={publish}><CloudUpload size={15} aria-hidden /></IconButton> :
          <>
            <span className="git-counts">
              <DirectionButton action={pullDiverged ? 'pullRebase' : 'pullBranch'} count={pullCount}
                label={pullLabel} disabled={!canPull && !canRebase}
                loading={(remoteWrite?.action === 'pullBranch' || remoteWrite?.action === 'pullRebase') && remoteWrite.remote === target.name}
                run={pullDiverged ? rebase.open : () => runRemote('pullBranch')} />
              <DirectionButton action="pushBranch" count={pushCount}
                label={pushLabel} disabled={!canPush} loading={remoteWrite?.action === 'pushBranch' && remoteWrite.remote === target.name}
                run={() => runRemote('pushBranch')} />
            </span>
          </>}
      </div>}
      {status.files.some(file => file.conflict) && <p className="error" role="status">{t('gitConflictHint')}</p>}
      {!scope?.scoped && !git.stale && remoteIssue && <p className="error" role="status">{t(remoteIssue)}</p>}
      {!scope?.scoped && staged.some(file => file.blocked) && <p className="error" role="status">{t('protectedStaged')}</p>}
      {status.rebase && <RebaseControls git={git} drafts={drafts} />}
      {!scope?.scoped && !status.rebase && <form onSubmit={e => {
        e.preventDefault();
        if (canCommit) run({ action: 'commitStaged', message: input.value, version: status.commit! });
      }}>
        <div className="commit-field">
          <textarea className="custom-scrollbar" aria-label={t('commitMessage')} placeholder={t('commitMessage')}
            readOnly={progress?.action === 'switchBranch' || progress?.action === 'renameBranch' || progress?.action === 'undoCommit'} rows={1} {...input.props} />
          <IconButton label={t(expanded ? 'collapseCommit' : 'expandCommit')} aria-expanded={expanded}
            onClick={() => expand(!expanded)}><ChevronDown size={15} /></IconButton>
        </div>
        {input.loading && <Loading label={t('loading')} compact />}
        {progress ?
          <button type="button" className="action primary" disabled aria-busy="true">
            <Spinner size={14} />{t(progressLabels[progress.action])}
          </button> :
          target?.publish && !status.files.length ?
          <button type="button" className="action primary" disabled={!canPublish} onClick={publish}>
            <CloudUpload size={14} aria-hidden />{t('publishBranch')}
          </button> :
          pullDiverged && !status.files.length ?
          <button type="button" className="action primary" disabled={!canRebase} onClick={rebase.open}>
            <RefreshCw size={14} aria-hidden />{t('pullRebase')}
          </button> :
          pending && !status.files.length ?
          <button type="button" className="action primary" disabled={!syncAction}
            title={syncAction === 'pullBranch' ? pullLabel : syncAction === 'pushBranch' ? pushLabel : undefined}
            onClick={() => syncAction && runRemote(syncAction)}>
            <RefreshCw size={14} aria-hidden />
            {t('syncChanges', { changes: [
              pending.behind && t('incomingCommits', { count: pending.behind }),
              pending.ahead && t('outgoingCommits', { count: pending.ahead }),
            ].filter(Boolean).join(' ') })}
          </button> :
          github && !status.files.length && status.hash ? github :
          <button type="submit" className="action primary" disabled={!canCommit}>
            <Check size={14} />{t('commitStaged')}
          </button>}
        {(!!status.files.length || !status.hash) && github}
      </form>}
      {(['conflict', 'staged', 'changes'] as const).map(side => <Group project={git.project!.id} key={side} side={side} readOnly={scope?.scoped}
        tree={git.tree} resolve={resolve} editingPaths={editingPaths} openFile={openFile} restore={confirmRestore} pending={action}
        status={status} disabled={disabled} selected={selected} open={open} run={run} />)}
      {rebase.dialog}
      {request && <PushConfirmation branch={request.branch} destination={request.destination} project={project} allowed={!!canConfirm}
        dismiss={() => setConfirm(undefined)} push={() => run({ action: 'pushBranch', version: request.version, remote: request.remote })} />}
    </>}
  </div>;
}
