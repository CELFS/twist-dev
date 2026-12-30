import { InlineTip } from './inline-tip';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, CloudUpload, GitBranch, GitGraph, RefreshCw } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton, Modal, Spinner } from '@twist/ui';
import type { Project } from '@twist/types';
import { BranchPicker } from './branch-picker';
import { TrackingCounts } from './git-directions';
import type { Git } from './git-panel';

export function BranchStatus({ git, drafts, openGit, graph, projects, jump }: {
  projects: Project[]; jump?: (id: number) => void;
  git: Git; drafts: boolean; openGit: () => void; graph?: () => void;
}) {
  const { t } = useLocale();
  const [picker, setPicker] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const dismiss = useCallback(() => setPicker(undefined), []);
  const { status, progress, busy, stale } = git;
  const project = git.project!;
  const { id, version: projectVersion, branch, commit, tracking } = project;
  const version = status?.history;
  const matches = status && status.head === (branch || '(detached)') && status.hash === commit;
  const ready = !project.git?.scoped && !!matches && !!version && !!commit && !busy && !stale && git.enabled;
  const identity = JSON.stringify([id, projectVersion, branch, commit, version]);
  const open = ready && picker === identity;
  useLayoutEffect(() => {
    if (picker && !open) dismiss();
    if (wasOpen.current && !open && document.hasFocus()) trigger.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [picker, open, dismiss]);
  const conflict = git.error === 'branchUnsafe';
  const BranchIcon = project.unpublished ? CloudUpload : GitBranch;
  const details = [project.name, branch || commit, project.unpublished ? t('graphUnpublished') : tracking?.upstream].filter(Boolean);
  const title = details.join(' · ');
  const reminder = project.mainReminder && branch === 'main' && <AlertCircle size={16} className="main-reminder"
    aria-label={t('mainReminder')} role="img" />;
  if (project.git?.scoped) return <div className="branch-status">
    <InlineTip label={t('scopedChanges') + '\n' + project.git.root}>
    <button type="button" className="status-action min-w-0" onClick={openGit}>
      <GitBranch size={14} aria-hidden /><span className="truncate">{branch || commit}</span>{reminder}
    </button>
    </InlineTip>
  </div>;
  return <div className="branch-status">
    <InlineTip label={details.join('\n')}>
    <button ref={trigger} type="button" className="status-action min-w-0" disabled={!ready}
      aria-label={t('switchBranch') + ' · ' + title} aria-haspopup="dialog" aria-expanded={open}
      onClick={event => {
        if (ready && !open && event.detail <= 1) setPicker(identity);
      }}>
      {progress?.action === 'switchBranch' ? <Spinner size={14} /> : <BranchIcon size={14} aria-hidden />}
      <span className="truncate">{branch || commit}</span>
      {reminder}
    </button>
    </InlineTip>
    {open && <BranchPicker project={project} projects={projects} jump={jump} version={version} drafts={drafts} dirty={!!status.files.length}
      dismiss={dismiss} switchTo={target => git.run({ action: 'switchBranch', target, projectVersion, version })} />}
    <TrackingCounts git={git} drafts={drafts} disabled={open || !ready} zeros="arrow" />
    <IconButton label={t('refreshLocal')} disabled={open || busy || !git.enabled} onClick={() => git.refresh()}>
      <RefreshCw size={14} />
    </IconButton>
    <span className="status-divider" aria-hidden />
    <IconButton className="icon-button status-graph" tipClassName="git-tip whitespace-pre-line"
      label={[t('commitGraph'), ...details].join('\n')}
      disabled={!ready || open || !graph} onClick={graph}>
      <GitGraph size={14} aria-hidden /><span>{t('commitGraph')}</span>
    </IconButton>
    {git.error && <IconButton label={t(git.error)} onClick={openGit}><AlertCircle size={14} className="error" /></IconButton>}
    {conflict && <Modal title={t('switchBlocked')} description={t('branchUnsafe')} closeLabel={t('close')}
      onDismiss={git.clearError}>
      <p className="mb-3 break-all text-sm">{project.path} · {branch}</p>
      <div className="flex justify-end gap-2">
        <button className="action" onClick={git.clearError}>{t('cancel')}</button>
        <button className="action primary" onClick={() => { git.clearError(); openGit(); }}>{t('reviewChanges')}</button>
      </div>
    </Modal>}
  </div>;
}
