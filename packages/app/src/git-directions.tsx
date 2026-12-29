import { ArrowDown, ArrowUp } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { GitStatus, Project } from '@twist/types';
import { IconButton } from '@twist/ui';
import type { Git } from './git-panel';

export type Direction = 'pullBranch' | 'pushBranch';

export function trackedAction(project: Project, status: GitStatus, action: Direction) {
  const { branch, commit, tracking } = project;
  if (!branch || !commit || !tracking || status.head !== branch || status.hash !== commit) return 'staleGit';
  const targets = status.remote?.targets.filter(target => target.upstream &&
    target.name + '/' + target.upstream === tracking.upstream);
  const target = targets?.[0];
  if (targets?.length !== 1 || !target?.version) return 'noUpstream';
  if (target.counts?.ahead !== tracking.ahead || target.counts.behind !== tracking.behind) return 'staleGit';
  if (tracking.ahead && tracking.behind) return 'diverged';
  if (status.files.some(file => file.conflict)) return 'operationPending';
  if (action === 'pullBranch' && status.files.length) return 'pullDirty';
  if (target.missing) return 'missingUpstream';
  if (action === 'pushBranch' && (target.pushBranch !== target.upstream || !tracking.ahead ||
    target.pushCounts?.ahead !== tracking.ahead || target.pushCounts.behind !== tracking.behind)) return 'pushTarget';
  if (action === 'pullBranch' && !tracking.behind) return 'staleGit';
  return { action, remote: target.name, version: target.version };
}

export function DirectionButton({ action, count, label, disabled, loading, run }: {
  action: Direction; count?: number; label: string; disabled: boolean; loading?: boolean; run: () => void;
}) {
  const Icon = action === 'pullBranch' ? ArrowDown : ArrowUp;
  return <IconButton className="icon-button git-direction" tipClassName="git-tip" label={label} aria-disabled={disabled} loading={loading}
    onClick={event => {
      event.stopPropagation();
      if (!disabled && !loading && event.detail <= 1) run();
    }}>
    {count !== undefined && <span>{count}</span>}<Icon size={14} aria-hidden />
  </IconButton>;
}

export function TrackingCounts({ git, drafts, disabled, zeros }: {
  git: Git; drafts: boolean; disabled?: boolean; zeros?: boolean | 'arrow';
}) {
  const { t } = useLocale();
  const { project, status, progress } = git;
  const tracking = project?.tracking;
  if (!project?.branch || project.git?.scoped || !tracking) return null;
  return <span className="git-counts" data-ahead={tracking.ahead > 0 || undefined}>
    {(['pullBranch', 'pushBranch'] as const).map(action => {
      const pull = action === 'pullBranch';
      const count = pull ? tracking.behind : tracking.ahead;
      if (!count && !zeros) return null;
      const resolved = git.enabled && status ? trackedAction(project, status, action) : undefined;
      const blocked = !!disabled || git.busy || (git.enabled && (git.stale || !resolved)) ||
        typeof resolved === 'string' || !!(pull && (drafts || project.changeCounts?.staged || project.changeCounts?.changes)) ||
        !!(tracking.ahead && tracking.behind);
      const label = [t(action), count, project.name, project.branch, tracking.upstream,
        ...(count && typeof resolved === 'string' ? [t(resolved)] : [])].join(' · ');
      const arrowOnly = zeros === 'arrow' && !count;
      return <DirectionButton key={action} action={action} count={arrowOnly ? undefined : count} label={label}
        disabled={blocked || !count} loading={progress?.action === action}
        run={() => git.runTracked(action)} />;
    })}
  </span>;
}
