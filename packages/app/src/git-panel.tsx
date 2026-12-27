import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ChevronDown, CloudUpload, FolderTree, List, Minus, Plus, RefreshCw } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, GitAction, GitStatus, Project } from '@twist/types';
import { IconButton, Modal, SelectMenu } from '@twist/ui';
import { useLiveRead } from './live';
import { ChangeFiles, type ChangeActions } from './change-files';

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

export function useGit(project: Project | undefined, visible: boolean) {
  const client = useQueryClient();
  const id = project?.id;
  const key = gitKey(id);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [tree, setTree] = useState(true);
  const mutation = useMutation({
    networkMode: 'always', retry: false,
    mutationFn: async ({ id, action }: { id: number; action: GitAction; draft: string }) => {
      await client.cancelQueries({ queryKey: gitKey(id) });
      await workspaceRequest(routes.git, id, action);
    },
    onSuccess: (_, { action, draft }) => {
      if (action.action === 'commitStaged') {
        setDrafts(old => old[draft] === action.message ? { ...old, [draft]: '' } : old);
      }
    },
    onSettled: (_, __, { id }) => client.invalidateQueries({ queryKey: gitKey(id) }),
  });
  const busy = mutation.isPending && mutation.variables.id === id;
  const enabled = !!id && visible && !busy && project?.state !== 'missing';
  const query = useQuery({
    queryKey: key, enabled: false, retry: false, networkMode: 'always', gcTime: 0,
    queryFn: async ({ signal }) => {
      const previous = client.getQueryData<GitStatus>(key);
      const request: Record<string, string> = { action: 'viewChanges' };
      if (previous) request.version = previous.version;
      const result = await workspaceRequest<GitStatus>(routes.git, id!, request, signal);
      return previous && previous.version === result.version ? previous : result;
    },
  });
  const refresh = async () => { if (enabled) await query.refetch({ cancelRefetch: false }); };
  // A fast mutation may settle before React renders the busy state.
  const submitted = mutation.variables?.id === id ? mutation.submittedAt : undefined;
  useLiveRead(enabled ? id : undefined, JSON.stringify([project?.branch, project?.commit, submitted]), refresh);
  const status = query.data;
  const draft = status?.draft;
  return {
    status, busy, tree, setTree,
    restore(key: string, message: string) {
      setDrafts(old => old[key] ? old : { ...old, [key]: message });
    },
    stale: query.isError,
    error: query.error?.message ?? (mutation.variables?.id === id ? mutation.error?.message : undefined),
    message: draft ? drafts[draft] ?? '' : '',
    edit: (message: string) => { if (draft) setDrafts(old => ({ ...old, [draft]: message })); },
    run: (action: GitAction) => {
      if (enabled && draft && !query.isError) mutation.mutate({ id, draft, action });
    },
  };
}

export const sideLabel = { conflict: 'conflicts', staged: 'stagedChanges', changes: 'changes' } as const;
type Git = ReturnType<typeof useGit>;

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
      <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <ChevronDown size={14} />{t(sideLabel[side])}<span>{files.length}</span>
      </button>
      {side !== 'conflict' && <IconButton label={t(stage ? 'stageAll' : 'unstageAll', { count })}
        disabled={disabled || !count} onClick={() => run({
          action: stage ? 'stageGroup' : 'unstageGroup', side, version: status.version,
        })}><Icon size={15} /></IconButton>}
    </div>
    {expanded && <ChangeFiles {...actions} files={files} side={side}
      selected={selected?.side === side ? selected.path : undefined}
      open={path => open({ kind: 'diff', draft: status.draft, side, path })} />}
  </section>;
}

type RemoteAction = Extract<GitAction, { remote: string }>;
const remoteIcons = { fetchRemote: RefreshCw, pullBranch: ArrowDown, pushBranch: ArrowUp, publishBranch: CloudUpload };

export function GitPanel({ git, selected, open, openFile, editingPath }: {
  git: Git; selected?: DiffSelection; open: (diff: DiffSelection) => void;
  openFile: (path: string) => void; editingPath?: string;
}) {
  const { t } = useLocale();
  const [remote, setRemote] = useState('');
  const [confirm, setConfirm] = useState<{ request: RemoteAction; syncVersion?: string }>();
  const [restore, setRestore] = useState<Change>();
  const { status, run, error, busy, stale } = git;
  const targets = status?.remote?.targets ?? [];
  const target = targets.find(r => r.name === remote) ?? targets.find(r => r.upstream) ?? targets[0];
  const actions: RemoteAction['action'][] = !target?.version ? [] :
    target.upstream ? ['fetchRemote', 'pullBranch', 'pushBranch'] :
    status?.remote?.unpublished && target.publish ? ['publishBranch'] : ['fetchRemote'];
  const counts = !stale && target?.upstream ? target.counts : undefined;
  const pending = counts && (counts.ahead || counts.behind) ? counts : undefined;
  const incoming = pending && t('incomingCommits', { count: pending.behind });
  const outgoing = pending && t('outgoingCommits', { count: pending.ahead });
  const diverged = !!pending?.ahead && !!pending.behind;
  const syncAction = !pending || diverged ? undefined : pending.ahead ? 'pushBranch' : 'pullBranch';
  const disabled = busy || stale;
  function blocked(action: RemoteAction['action']) {
    return disabled || !actions.includes(action) || (action === 'pullBranch' && !!status?.files.length) ||
      (action === 'pushBranch' && !target?.push);
  }
  function runRemote(action: RemoteAction['action'], syncVersion?: string) {
    if (!target?.version || blocked(action)) return;
    const request = { action, remote: target.name, version: target.version };
    if (action === 'pushBranch' || action === 'publishBranch') setConfirm({ request, syncVersion });
    else run(request);
  }
  const request = confirm?.request;
  const canConfirm = request && !blocked(request.action) && request.remote === target?.name &&
    request.version === target.version && (!confirm.syncVersion || confirm.syncVersion === status?.version);
  const canCommit = !disabled && status?.commit && git.message.trim();
  const canRestore = restore && !disabled && restore.path !== editingPath && status?.files.some(file =>
    file.id === restore.id && file.restorable && file.version === restore.version);
  return <div className="source-panel">
    <div className="source-tools">
      <strong className="flex min-w-0 items-center gap-1">
        <span className="truncate" title={status?.head}>{status?.head}</span>
        {pending && target && <span className="shrink-0 font-normal" title={target.name + '/' + target.upstream}>
          {incoming} {outgoing}
        </span>}
      </strong>
      <small className="muted">{status?.hash}</small>
      <IconButton label={t(git.tree ? 'showChangeList' : 'showChangeTree')} onClick={() => git.setTree(!git.tree)}>
        {git.tree ? <List size={15} /> : <FolderTree size={15} />}
      </IconButton>
    </div>
    {error && <p role="alert" className="error">{t(error)}</p>}
    {status && <>
      {target && <div className="remote-tools">
        <SelectMenu label={t('remote')} value={target.name} disabled={disabled} onChange={setRemote}
          options={targets.map(r => ({ label: r.name, value: r.name }))} />
        {actions.map(action => {
          const Icon = remoteIcons[action];
          return <IconButton key={action} label={t(action)} disabled={blocked(action)} onClick={() => runRemote(action)}>
            <Icon size={15} aria-hidden />
          </IconButton>;
        })}
      </div>}
      {diverged && error !== 'diverged' && <p className="error" role="status">{t('diverged')}</p>}
      <form onSubmit={e => {
        e.preventDefault();
        if (canCommit) run({ action: 'commitStaged', message: git.message, version: status.commit! });
      }}>
        <textarea className="custom-scrollbar" aria-label={t('commitMessage')} placeholder={t('commitMessage')}
          rows={2} value={git.message} onChange={e => git.edit(e.target.value)} />
        {pending && !status.files.length ?
          <button type="button" className="action primary" disabled={!syncAction || blocked(syncAction)}
            onClick={() => syncAction && runRemote(syncAction, status.version)}>
            <RefreshCw size={14} aria-hidden />
            {t('syncChanges', { changes: [pending.behind && incoming, pending.ahead && outgoing].filter(Boolean).join(' ') })}
          </button> :
          <button type="submit" className="action primary" disabled={!canCommit}><Check size={14} />{t('commitStaged')}</button>}
      </form>
      {(['conflict', 'staged', 'changes'] as const).map(side => <Group key={side} side={side}
        tree={git.tree} editingPath={editingPath} openFile={openFile} restore={setRestore}
        status={status} disabled={disabled} selected={selected} open={open} run={run} />)}
      {restore && <Modal title={t('restoreFile')} description={t('restoreFileHint', { path: restore.path })}
        closeLabel={t('close')} onDismiss={() => setRestore(undefined)}>
        {!canRestore && <p className="error mb-3 text-sm">{t(restore.path === editingPath ? 'saveBeforeRestore' : 'staleGit')}</p>}
        <button className="action primary" disabled={!canRestore} onClick={() => {
          if (!canRestore || !restore.version) return;
          setRestore(undefined);
          run({ action: 'restoreFile', file: restore.id, side: 'changes', version: restore.version });
        }}>{t('restoreFile')}</button>
      </Modal>}
      {request && <Modal title={t(request.action)} description={t('pushHint', { branch: status.head, remote: request.remote })}
        closeLabel={t('close')} onDismiss={() => setConfirm(undefined)}>
        <button className="action primary" disabled={!canConfirm} onClick={() => {
          if (!canConfirm) return;
          setConfirm(undefined);
          run(request);
        }}>{t(request.action)}</button>
      </Modal>}
    </>}
  </div>;
}
