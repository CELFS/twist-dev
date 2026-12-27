import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CloudUpload, GitBranch, RefreshCw } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { LocalBranch } from '@twist/types';
import { IconButton, Loading, SelectMenu, Spinner } from '@twist/ui';
import { progressLabels, PublishConfirmation, remoteControls, type Git } from './git-panel';

export function BranchStatus({ git, drafts, openGit }: { git: Git; drafts: boolean; openGit: () => void }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ branch: string; remote: string; version: string }>();
  const { status, progress, busy, stale } = git;
  const project = git.project!;
  const { id, version: projectVersion, branch, commit, tracking } = project;
  const version = status?.history;
  const matches = status && status.head === (branch || '(detached)') && status.hash === commit;
  const ready = !!matches && !!version && !!commit && !busy && !stale && git.enabled;
  const branches = useQuery({
    queryKey: ['branches', id, projectVersion, version], enabled: open && ready, retry: false, gcTime: 0,
    queryFn: ({ signal }) => workspaceRequest<LocalBranch[]>(routes.git, id,
      { action: 'viewBranches', version: version!, projectVersion }, signal),
  });
  const reason = drafts ? 'branchDrafts' : status?.files.length ? 'branchDirty' : branches.error?.message;
  const { target, actions, syncAction, blocked, diverged, counts } = remoteControls(git);
  const publish = actions.includes('publishBranch') && !tracking;
  const tracked = tracking && target?.upstream && tracking.upstream === target.name + '/' + target.upstream &&
    counts?.ahead === tracking.ahead && counts.behind === tracking.behind;
  const action = publish ? 'publishBranch' : tracked ? syncAction : undefined;
  const allowed = ready && !!action && !blocked(action) && (action !== 'pullBranch' || !drafts);
  const label = progress ? t(progressLabels[progress.action]) : publish ? t('publishTo', { branch, remote: target?.name }) :
    diverged ? t('diverged') : !target?.upstream ? t('noUpstream') :
      [t(action ?? 'branchSync'), target.name + '/' + target.upstream].join(' · ');
  const title = [project.name, branch || commit, tracking?.upstream].filter(Boolean).join(' · ');
  return <div className="branch-status">
    <SelectMenu label={t('switchBranch')} disabled={!ready} onOpenChange={setOpen}
      trigger={<button type="button" className="status-action min-w-0" title={title} aria-label={t('switchBranch') + ' · ' + title}>
        {progress?.action === 'switchBranch' ? <Spinner size={14} /> : <GitBranch size={14} aria-hidden />}
        <span className="truncate">{branch || commit}</span>
      </button>}
      message={reason ? <p role="status" className="p-2 text-sm">{t(reason)}</p> :
        branches.isFetching ? <Loading label={t('loading')} compact /> : undefined}
      value={branches.data?.find(b => b.current)?.target ?? ''}
      options={(branches.data ?? []).map(b => ({
        value: b.target, disabled: b.current || b.occupied || !!reason || branches.isFetching,
        label: b.occupied ? b.name + ' · ' + t('branchOccupied') : b.name,
      }))} onChange={key => {
        if (!ready || reason || branches.isFetching ||
          !branches.data?.some(b => b.target === key && !b.occupied && !b.current)) return;
        setOpen(false);
        git.run({ action: 'switchBranch', target: key, projectVersion, version });
      }} />
    {tracking && <span className="tabular-nums" title={tracking.upstream}>
      {t('incomingCommits', { count: tracking.behind })} {t('outgoingCommits', { count: tracking.ahead })}
    </span>}
    {branch && <IconButton label={label} disabled={!allowed} loading={!!progress && 'remote' in progress}
      onClick={() => {
        if (!allowed || !target?.version || !action) return;
        const remote = target.name;
        if (action === 'publishBranch') setConfirm({ branch, remote, version: target.version });
        else git.run({ action, remote, version: target.version }, true);
      }}>{publish ? <CloudUpload size={14} /> : <RefreshCw size={14} />}</IconButton>}
    {git.error && <IconButton label={t(git.error)} onClick={openGit}><AlertCircle size={14} className="error" /></IconButton>}
    {confirm && <PublishConfirmation {...confirm} project={project}
      allowed={allowed && publish && confirm.branch === branch && confirm.remote === target?.name && confirm.version === target.version}
      dismiss={() => setConfirm(undefined)} publish={() => git.run({
        action: 'publishBranch', remote: confirm.remote, version: confirm.version,
      })} />}
  </div>;
}
