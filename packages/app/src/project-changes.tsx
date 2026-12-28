import { useEffect, useRef, useState } from 'react';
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

export function GroupChanges({ projects, selected, locate, disabled }: {
  projects: { id: number; name: string; path: string; counts: Counts }[];
  selected?: number; locate: (id: number) => void; disabled: boolean;
}) {
  const [step, setStep] = useState(0);
  const host = useRef<HTMLSpanElement>(null);
  const total = projects.length;
  useEffect(() => {
    if (total < 2) return;
    const timer = window.setInterval(() => {
      if (!host.current?.matches(':hover, :focus-within')) setStep(value => value + 1);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [total]);
  if (!total) return null;
  const current = projects[step % total]!;
  const previous = total > 1 && step > 0 ? projects[(step - 1) % total] : undefined;
  return <span className="group-changes" ref={host}>
    <span key={step} className="group-roll">
      {previous && <span aria-hidden><span className="truncate" data-selected={previous.id === selected}>{previous.name}</span>
        <ChangeCounts counts={previous.counts} /></span>}
      <span>
        <button type="button" className="truncate" title={current.name + ' · ' + current.path}
          aria-pressed={selected === current.id} disabled={disabled}
          onClick={() => locate(current.id)}>{current.name}</button>
        <ChangeCounts counts={current.counts} />
      </span>
    </span>
  </span>;
}
