import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { GitStatus, Project } from '@twist/types';
import { IconButton, Modal } from '@twist/ui';
import type { Git } from './git-panel';

export type Direction = 'pullBranch' | 'pullRebase' | 'pushBranch';

export function trackedAction(project: Project, status: GitStatus, action: Direction) {
  const { branch, commit, tracking } = project;
  if (!branch || !commit || !tracking || status.head !== branch || status.hash !== commit) return 'staleGit';
  const targets = status.remote?.targets.filter(target => target.upstream &&
    target.name + '/' + target.upstream === tracking.upstream);
  const target = targets?.[0];
  if (targets?.length !== 1 || !target?.version) return 'noUpstream';
  if (target.counts?.ahead !== tracking.ahead || target.counts.behind !== tracking.behind) return 'staleGit';
  const diverged = !!(tracking.ahead && tracking.behind);
  if (action === 'pullRebase' && !diverged) return 'staleGit';
  if (action !== 'pullRebase' && diverged) return 'diverged';
  if (status.files.some(file => file.conflict)) return 'operationPending';
  if (action !== 'pushBranch' && status.files.length) return 'pullDirty';
  if (target.missing) return 'missingUpstream';
  if (action === 'pushBranch' && (target.pushBranch !== target.upstream || !tracking.ahead ||
    target.pushCounts?.ahead !== tracking.ahead || target.pushCounts.behind !== tracking.behind)) return 'pushTarget';
  if (action === 'pullBranch' && !tracking.behind) return 'staleGit';
  return { action, remote: target.name, version: target.version };
}

export function DirectionButton({ action, count, label, disabled, loading, run }: {
  action: Direction; count?: number; label: string; disabled: boolean; loading?: boolean; run: () => void;
}) {
  const Icon = action === 'pushBranch' ? ArrowUp : ArrowDown;
  return <IconButton className="icon-button git-direction" tipClassName="git-tip" label={label} aria-disabled={disabled} loading={loading}
    data-pending={!!count || undefined}
    onClick={event => {
      event.stopPropagation();
      if (!disabled && !loading && event.detail <= 1) run();
    }}>
    {count !== undefined && <span>{count}</span>}<Icon size={14} aria-hidden />
  </IconButton>;
}

export function useRebasePrompt(project: Project | undefined, upstream: string | undefined,
  version: string | undefined, allowed: boolean, run: () => void) {
  const { t } = useLocale();
  const [pending, setPending] = useState<string>();
  const identity = () => JSON.stringify([project?.id, project?.version, project?.branch, project?.commit,
    project?.tracking?.ahead, project?.tracking?.behind, upstream, version]);
  const dismiss = () => setPending(undefined);
  const ready = pending && allowed && pending === identity();
  return {
    open: () => { if (allowed) setPending(identity()); },
    dialog: pending && project && <Modal title={t('pullRebase')} description={project.name + ' · ' + project.path}
      closeLabel={t('close')} onDismiss={dismiss}>
      <p className="text-sm">{ready ? t('rebaseHint', { branch: project.branch, upstream }) : t('staleGit')}</p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" className="action" onClick={dismiss}>{t('cancel')}</button>
        <button type="button" className="action primary" disabled={!ready} onClick={event => {
          if (!ready || event.detail > 1) return;
          dismiss();
          run();
        }}>{t('pullRebase')}</button>
      </div>
    </Modal>,
  };
}

export function TrackingCounts({ git, drafts, disabled, zeros }: {
  git: Git; drafts: boolean; disabled?: boolean; zeros?: boolean | 'arrow';
}) {
  const { t } = useLocale();
  const { project, status, progress } = git;
  const tracking = project?.tracking;
  const diverged = !!(tracking?.ahead && tracking.behind);
  const blocked = !!disabled || git.busy || (git.enabled && git.stale);
  const dirty = !!(drafts || project?.changeCounts?.staged || project?.changeCounts?.changes);
  const request = diverged && git.enabled && project && status ? trackedAction(project, status, 'pullRebase') : undefined;
  const target = typeof request === 'object' ? request : undefined;
  const rebase = useRebasePrompt(project, tracking?.upstream, target?.version,
    diverged && !blocked && !dirty && (!git.enabled || !!target),
    () => target ? git.run(target) : git.runTracked('pullRebase'));
  if (!project?.branch || project.git?.scoped || !tracking) return null;
  return <span className="git-counts">
    {([diverged ? 'pullRebase' : 'pullBranch', 'pushBranch'] as const).map(action => {
      const pull = action !== 'pushBranch';
      const count = pull ? tracking.behind : tracking.ahead;
      if (!count && !zeros) return null;
      const resolved = action === 'pullRebase' ? request : git.enabled && status ? trackedAction(project, status, action) : undefined;
      const unavailable = blocked || (git.enabled && !resolved) || typeof resolved === 'string' || (pull ? dirty : diverged);
      const label = [t(action), count, project.name, project.branch, tracking.upstream,
        ...(count && typeof resolved === 'string' ? [t(resolved)] : [])].join(' · ');
      const arrowOnly = zeros === 'arrow' && !count;
      return <DirectionButton key={action} action={action} count={arrowOnly ? undefined : count} label={label}
        disabled={unavailable || !count} loading={progress?.action === action}
        run={action === 'pullRebase' ? rebase.open : () => git.runTracked(action)} />;
    })}
    {rebase.dialog}
  </span>;
}
