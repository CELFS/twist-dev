import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Minus, Plus, RefreshCw } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, GitAction, GitStatus, Project } from '@twist/types';
import { IconButton, Modal, SelectMenu } from '@twist/ui';
import { useLiveRead } from './live';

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
  useLiveRead(enabled ? id : undefined, JSON.stringify([project?.branch, project?.commit]), refresh);
  const status = query.data;
  const draft = status?.draft;
  return {
    status, busy, refresh,
    restore(key: string, message: string) {
      setDrafts(old => old[key] ? old : { ...old, [key]: message });
    },
    loading: query.isFetching, stale: query.isError,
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

function Group({ side, status, disabled, selected, open, run }: {
  side: ChangeSide; status: GitStatus; disabled: boolean; selected?: DiffSelection;
  open: (diff: DiffSelection) => void; run: Git['run'];
}) {
  const { t } = useLocale();
  const [expanded, expand] = useState(true);
  const files = status.files.filter(f => f[side]);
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
    {expanded && files.map(file => <div className="change-row" key={file.id}>
      <button className="file-entry" title={file.old ? file.old + ' → ' + file.path : file.path}
        aria-pressed={selected?.path === file.path && selected.side === side}
        onClick={() => open({ kind: 'diff', draft: status.draft, side, path: file.path })}>
        <b className={stage ? 'modified' : 'accent'}>{file.xy[stage ? 1 : 0]}</b>
        <span className="truncate">{file.path.split('/').at(-1)}</span>
        <small className="truncate muted">{file.path.split('/').slice(0, -1).join('/')}</small>
      </button>
      {file.version ? <IconButton label={t(stage ? 'stageFile' : 'unstageFile', { path: file.path })} disabled={disabled}
        onClick={() => run({ action: stage ? 'stageFile' : 'unstageFile', side, file: file.id, version: file.version! })}>
        <Icon size={15} />
      </IconButton> : <small className="muted">{t('readOnly')}</small>}
    </div>)}
  </section>;
}

export function GitPanel({ git, selected, open }: {
  git: Git; selected?: DiffSelection; open: (diff: DiffSelection) => void;
}) {
  const { t } = useLocale();
  const [remote, setRemote] = useState('');
  const [confirm, setConfirm] = useState<Extract<GitAction, { remote: string }>>();
  const { status, run, error, busy, stale } = git;
  const targets = status?.remote?.targets ?? [];
  const target = targets.find(r => r.name === remote) ?? targets.find(r => r.upstream) ?? targets[0];
  const disabled = busy || stale;
  const canCommit = !disabled && status?.commit && git.message.trim();
  return <div className="source-panel">
    <div className="source-tools">
      <strong className="truncate" title={status?.head}>{status?.head}</strong>
      <small className="muted">{status?.hash}</small>
      <IconButton label={t('refresh')} disabled={busy || git.loading} onClick={git.refresh}><RefreshCw size={14} /></IconButton>
    </div>
    {error && <p role="alert" className="error">{t(error)}</p>}
    {status && <>
      {target && <div className="remote-tools">
        <SelectMenu label={t('remote')} value={target.name} disabled={disabled} onChange={setRemote}
          options={targets.map(r => ({ label: r.name, value: r.name }))} />
        {(['fetchRemote', 'pullBranch', 'pushBranch', 'publishBranch'] as const).map(action => {
          if (action === 'publishBranch' && !status.remote?.unpublished) return null;
          const allowed = action === 'fetchRemote' || (action === 'publishBranch' ? target.publish :
            target.upstream && (action === 'pullBranch' ? !status.files.length : target.push));
          return <button key={action} className="action" disabled={disabled || !target.version || !allowed}
            onClick={() => {
              const request = { action, remote: target.name, version: target.version! };
              if (action === 'pushBranch' || action === 'publishBranch') setConfirm(request);
              else run(request);
            }}>{t(action)}</button>;
        })}
      </div>}
      <form onSubmit={e => {
        e.preventDefault();
        if (canCommit) run({ action: 'commitStaged', message: git.message, version: status.commit! });
      }}>
        <textarea className="custom-scrollbar" aria-label={t('commitMessage')} placeholder={t('commitMessage')}
          rows={2} value={git.message} onChange={e => git.edit(e.target.value)} />
        <button type="submit" className="action primary" disabled={!canCommit}><Check size={14} />{t('commitStaged')}</button>
      </form>
      {(['conflict', 'staged', 'changes'] as const).map(side => <Group key={side} side={side}
        status={status} disabled={disabled} selected={selected} open={open} run={run} />)}
      {confirm && <Modal title={t(confirm.action)} description={t('pushHint', { branch: status.head, remote: confirm.remote })}
        closeLabel={t('close')} onDismiss={() => setConfirm(undefined)}>
        <button className="action primary" disabled={disabled || confirm.version !== target?.version}
          onClick={() => { setConfirm(undefined); run(confirm); }}>{t(confirm.action)}</button>
      </Modal>}
    </>}
  </div>;
}
