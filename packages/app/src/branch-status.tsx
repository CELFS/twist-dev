import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, CloudUpload, GitBranch, GitGraph, RefreshCw } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton, Spinner } from '@twist/ui';
import type { Project } from '@twist/types';
import { BranchPicker } from './branch-picker';
import { TrackingCounts } from './git-directions';
import { progressLabels, PublishConfirmation, remoteControls, type Git } from './git-panel';

export function BranchStatus({ git, drafts, openGit, graph, projects, jump }: {
  projects: Project[]; jump?: (id: number) => void;
  git: Git; drafts: boolean; openGit: () => void; graph?: () => void;
}) {
  const { t } = useLocale();
  const [picker, setPicker] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const dismiss = useCallback(() => setPicker(undefined), []);
  const [confirm, setConfirm] = useState<{ branch: string; remote: string; version: string }>();
  const { status, progress, busy, stale } = git;
  const project = git.project!;
  const { id, version: projectVersion, branch, commit, tracking } = project;
  const version = status?.history;
  const matches = status && status.head === (branch || '(detached)') && status.hash === commit;
  const ready = !!matches && !!version && !!commit && !busy && !stale && git.enabled;
  const identity = JSON.stringify([id, projectVersion, branch, commit, version]);
  const open = ready && picker === identity;
  useLayoutEffect(() => {
    if (picker && !open) dismiss();
    if (wasOpen.current && !open && document.hasFocus()) trigger.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [picker, open, dismiss]);
  const { target, actions, syncAction, blocked, diverged, counts } = remoteControls(git, drafts);
  const publish = actions.includes('publishBranch') && !tracking;
  const tracked = tracking && target?.upstream && tracking.upstream === target.name + '/' + target.upstream &&
    counts?.ahead === tracking.ahead && counts.behind === tracking.behind;
  const action = publish ? 'publishBranch' : tracked ? syncAction : undefined;
  const allowed = ready && !!action && !blocked(action);
  const label = progress ? t(progressLabels[progress.action]) : publish ? t('publishTo', { branch, remote: target?.name }) :
    diverged ? t('diverged') : !target?.upstream ? t('noUpstream') :
      [t(action ?? 'branchSync'), target.name + '/' + target.upstream].join(' · ');
  const title = [project.name, branch || commit, tracking?.upstream].filter(Boolean).join(' · ');
  return <div className="branch-status">
    <button ref={trigger} type="button" className="status-action min-w-0" title={title} disabled={!ready}
      aria-label={t('switchBranch') + ' · ' + title} aria-haspopup="dialog" aria-expanded={open}
      onClick={event => {
        if (ready && !open && event.detail <= 1) setPicker(identity);
      }}>
      {progress?.action === 'switchBranch' ? <Spinner size={14} /> : <GitBranch size={14} aria-hidden />}
      <span className="truncate">{branch || commit}</span>
    </button>
    {open && <BranchPicker project={project} projects={projects} jump={jump} version={version} drafts={drafts} dirty={!!status.files.length}
      dismiss={dismiss} switchTo={target => git.run({ action: 'switchBranch', target, projectVersion, version })} />}
    <TrackingCounts git={git} drafts={drafts} disabled={open || !ready} zeros="arrow" />
    {branch && <IconButton label={label} disabled={open || !allowed} loading={!!progress && 'remote' in progress}
      onClick={() => {
        if (open || !allowed || !target?.version || !action) return;
        const remote = target.name;
        if (action === 'publishBranch') setConfirm({ branch, remote, version: target.version });
        else git.run({ action, remote, version: target.version }, true);
      }}>{publish ? <CloudUpload size={14} /> : <RefreshCw size={14} />}</IconButton>}
    <span className="status-divider" aria-hidden />
    <IconButton className="icon-button status-graph" label={t('commitGraph') + ' · ' + title}
      disabled={!ready || open || !graph} onClick={graph}>
      <GitGraph size={14} aria-hidden /><span>{t('commitGraph')}</span>
    </IconButton>
    {git.error && <IconButton label={t(git.error)} onClick={openGit}><AlertCircle size={14} className="error" /></IconButton>}
    {confirm && <PublishConfirmation {...confirm} project={project}
      allowed={allowed && publish && confirm.branch === branch && confirm.remote === target?.name && confirm.version === target.version}
      dismiss={() => setConfirm(undefined)} publish={() => git.run({
        action: 'publishBranch', remote: confirm.remote, version: confirm.version,
      })} />}
  </div>;
}
