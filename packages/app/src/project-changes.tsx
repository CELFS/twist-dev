import { useEffect, useState } from 'react';
import { useLocale } from '@twist/i18n';
import type { Project } from '@twist/types';

type Counts = NonNullable<Project['changeCounts']>;

export function visibleChanges(project: Project) {
  const counts = project.changeCounts;
  if (project.state !== 'missing' && (project.branch || project.commit) && counts && (counts.staged || counts.changes)) return counts;
}

export function ChangeCounts({ counts }: { counts: Counts }) {
  const { t } = useLocale();
  return <span className="inline-flex shrink-0 gap-1">
    <span className="change-count" data-side="staged" title={t('stagedChanges')} aria-label={t('stagedChanges') + ' ' + counts.staged}>{counts.staged}</span>
    <span className="change-count" title={t('changes')} aria-label={t('changes') + ' ' + counts.changes}>{counts.changes}</span>
  </span>;
}

export function GroupChanges({ projects }: { projects: { id: number; name: string; counts: Counts }[] }) {
  const [step, setStep] = useState(0);
  const total = projects.length;
  useEffect(() => {
    if (total < 2) return;
    const timer = window.setInterval(() => setStep(value => value + 1), 4000);
    return () => window.clearInterval(timer);
  }, [total]);
  if (!total) return null;
  const current = projects[step % total]!;
  const previous = total > 1 && step > 0 ? projects[(step - 1) % total] : undefined;
  return <span className="group-changes" title={current.name}>
    <span key={step} className="group-roll">
      {previous && <span aria-hidden><span className="truncate">{previous.name}</span><ChangeCounts counts={previous.counts} /></span>}
      <span><span className="truncate">{current.name}</span><ChangeCounts counts={current.counts} /></span>
    </span>
  </span>;
}
