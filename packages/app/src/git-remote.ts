import { useLocale } from '@twist/i18n';
import type { Git } from './git-panel';

export function useGitRemote(git: Git, drafts: boolean, remoteName = git.remoteName) {
  const { t, i18n } = useLocale();
  const { status } = git;
  const targets = status?.remote?.targets ?? [];
  const target = targets.find(item => item.name === remoteName) ?? targets.find(item => item.upstream) ??
    targets.find(item => item.preferred) ?? targets[0];
  const project = git.project;
  const disabled = git.busy || git.stale;
  const stale = disabled || !status || !project?.branch || project.branch !== status.head || project.commit !== status.hash;
  const conflict = status?.files.some(file => file.conflict);
  const pull = target?.counts, push = target?.pushCounts;
  const pullDiverged = !!(pull?.ahead && pull.behind);
  const diverged = pullDiverged || !!(push?.ahead && push.behind);
  const destination = target?.pushBranch && target.name + '/' + target.pushBranch;
  const upstream = targets.find(item => item.upstream);
  const upstreamName = upstream && upstream.name + '/' + upstream.upstream;
  const pushTarget = targets.find(item => item.pushBranch);
  const pushName = pushTarget && pushTarget.name + '/' + pushTarget.pushBranch;
  const tracking = project?.tracking;
  const comparable = tracking && upstream?.counts && upstreamName === tracking.upstream &&
    tracking.ahead === upstream.counts.ahead && tracking.behind === upstream.counts.behind;
  const fetched = target?.fetchedAt ? t('remoteFetched', { time: new Date(target.fetchedAt).toLocaleString(i18n.language) }) : t('graphFetchUnknown');
  const canPull = !stale && !drafts && !status.files.length && !!pull?.behind && !pull.ahead;
  const canRebase = !stale && !drafts && !status.files.length && pullDiverged && !!target?.version &&
    target === upstream && !target.missing;
  const canPush = !stale && !conflict && !!destination && !!push?.ahead && !push.behind;
  const canPublish = !stale && !conflict && !!target?.publish && !!target.version;
  const pending = pull && (pull.ahead || pull.behind) ? pull : undefined;
  const sameTarget = comparable && target === upstream && destination === upstreamName &&
    pull?.ahead === push?.ahead && pull?.behind === push?.behind;
  const syncAction: 'pullBranch' | 'pushBranch' | undefined = !sameTarget || !pending || diverged || target?.missing ? undefined :
    canPull ? 'pullBranch' : canPush ? 'pushBranch' : undefined;
  const pullLabel = [t(pullDiverged ? 'pullRebase' : 'pullBranch'), upstreamName || t('noUpstream'),
    upstream && upstream !== target ? t('selectRemoteFor', { remote: upstream.name }) :
      drafts ? t('branchDrafts') : !!status?.files.length && t('pullDirty')]
    .filter(Boolean).join(' · ');
  const pushLabel = [t('pushBranch'), pushName && pushTarget?.pushCounts ?
    t('pushComparison', { destination: pushName, ...pushTarget.pushCounts }) : [pushName, t('pushTarget')].filter(Boolean).join(' · '),
    pushTarget && pushTarget !== target && t('selectRemoteFor', { remote: pushTarget.name })].filter(Boolean).join(' · ');
  const rebaseIssue = drafts ? 'branchDrafts' : status?.files.length ? 'pullDirty' : 'rebaseAvailable';
  const remoteIssue = target?.missing ? 'missingUpstream' : upstream && !upstream.counts ? 'noUpstream' :
    pullDiverged ? rebaseIssue :
    diverged ? 'diverged' : target && !status?.remote?.unpublished && !pushTarget?.pushCounts ? 'pushTarget' : undefined;
  const pullCount = comparable && target === upstream ? pull?.behind || undefined : undefined;
  const pushCount = sameTarget ? push?.ahead || undefined : undefined;
  return { targets, target, disabled, stale, destination, pullCount, pushCount, fetched, canPull, canPush,
    canPublish, pending, sameTarget, syncAction, pullLabel, pushLabel, remoteIssue, pullDiverged, canRebase, upstreamName };
}
