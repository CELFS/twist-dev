import { useState } from 'react';
import { GitGraph } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Project } from '@twist/types';
import { IconButton, SelectMenu } from '@twist/ui';
import { useCommitHistory } from './git-history';
import { TrackingCounts } from './git-directions';
import { useGit } from './git-panel';

const filters = ['gitAll', 'gitModified', 'gitAhead', 'gitBehind', 'conflicts', 'gitProblems', 'gitUntrackedBranch'] as const;

function issue(p: Project) {
  if (p.state === 'missing') return 'missing';
  if (!p.changeCounts) return 'gitUnknown';
  if (p.git?.scoped) return 'gitScoped';
  if (!p.branch) return 'gitDetached';
  if (p.changeCounts.missing) return 'gitUnknown';
  if (!p.tracking) return 'gitUntrackedBranch';
}

function matches(p: Project, filter: string) {
  switch (filter) {
    case 'gitModified': return !!p.changeCounts?.total;
    case 'gitAhead': return !!p.tracking?.ahead;
    case 'gitBehind': return !!p.tracking?.behind;
    case 'conflicts': return !!p.changeCounts?.conflicts;
    case 'gitProblems': return !!p.changeCounts?.conflicts || ['gitDetached', 'missing', 'gitUnknown'].includes(issue(p) ?? '');
    case 'gitUntrackedBranch': return issue(p) === filter;
    default: return true;
  }
}

interface Actions {
  selected?: number; disabled: boolean; drafts: (id: number) => boolean;
  select: (id: number, tab: 'git') => void; openGraph: (project: Project) => void;
}

function GitRow({ p, selected, disabled, drafts, select, openGraph }: Actions & { p: Project }) {
  const { t } = useLocale();
  const git = useGit(p, false);
  const counts = p.changeCounts;
  const problem = issue(p);
  const readable = !disabled && p.state !== 'missing' && !p.git?.scoped;
  const history = useCommitHistory(p.id, counts?.history, readable && !git.busy, true);
  const latest = history.entries[0];
  return <div className="git-overview-row" data-selected={selected === p.id} data-project={p.id}>
    <button type="button" className="grid min-w-0 text-left" title={[p.path, p.packageVersion].filter(Boolean).join(' · ')} disabled={disabled}
      onClick={() => select(p.id, 'git')}>
      <strong className="truncate">{p.name}{p.packageVersion && ' · ' + p.packageVersion}</strong>
      <span className="muted truncate" dir="rtl"><bdi>{p.path}</bdi></span>
    </button>
    <div className="grid min-w-0">
      <span className="truncate" title={p.branch}>{p.branch || (p.commit && t('gitDetached'))}</span>
      <span className="muted truncate" title={latest?.subject}>
        {[p.commit, latest?.subject, history.query.error && t('gitUnknown')].filter(Boolean).join(' · ')}
      </span>
    </div>
    <div className="flex flex-wrap items-center gap-1">
      {counts && <button className="action" disabled={disabled} onClick={() => select(p.id, 'git')}>
        {t('gitFileCount', { count: counts.total })}
      </button>}
      {!!counts?.conflicts && <span className="error">{t('conflicts')} · {counts.conflicts}</span>}
      {problem ? <span className="muted">{t(problem)}</span> :
        <TrackingCounts git={git} drafts={drafts(p.id)} disabled={disabled || !!counts?.conflicts} zeros />}
      {readable && p.commit && <IconButton label={t('commitGraph') + ' · ' + p.name}
        onClick={() => openGraph(p)}><GitGraph size={15} /></IconButton>}
    </div>
    {git.error && <p role="alert" className="error">{t(git.error)}</p>}
  </div>;
}

export function GitOverview({ projects, ...actions }: Actions & { projects: Project[] }) {
  const { t } = useLocale();
  const [filter, setFilter] = useState<string>('gitAll');
  const rows = projects.filter(p => (p.git || p.branch || p.commit || p.state === 'missing') && matches(p, filter));
  return <>
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
      <SelectMenu label={t('gitFilter')} value={filter} onChange={setFilter}
        options={filters.map(value => ({ value, label: t(value) }))} />
      <span className="change-group-count">{rows.length}</span>
      <span className="muted">{t('gitLocalTracking')}</span>
    </div>
    {rows.map(p => <GitRow key={p.id} p={p} {...actions} />)}
    {!rows.length && <p className="empty">{t('noMatches')}</p>}
  </>;
}
