import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChevronDown, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Note, NoteIndex, WorkflowStep } from '@twist/types';
import { IconButton, SelectMenu } from '@twist/ui';
import { notes } from './notebook';
import { Screenshot } from './note-blocks';

export function startRun(template: Note, day: string): Note {
  return { ...template, template: template.id, kind: 'run', day, id: 0, revision: 0,
    steps: template.steps.map(s => ({ ...s, done: false, evidence: 0 })) };
}

function Evidence({ project, id }: { project: number; id: number }) {
  const { t } = useLocale();
  const [open, expand] = useState(false);
  const result = useQuery({ queryKey: ['evidence', project, id], enabled: open, gcTime: 0,
    queryFn: ({ signal }) => notes<Note>({ action: 'read', project, id }, signal) });
  return <details onToggle={e => expand(e.currentTarget.open)}>
    <summary><ChevronDown size={14} />{t('evidence')}</summary>
    {open && result.data?.kind === 'capture' && result.data.blocks.map((block,i) => block.kind === 'image'
      ? <Screenshot key={i} value={block.value} /> : <p key={i}>{block.value}</p>)}
    {result.isError && <p role="alert">{t('noteError')}</p>}
  </details>;
}

export function Workflow({ note, change, links, captures }: {
  note: Note; change: (patch: Partial<Note>) => void; captures: NoteIndex[];
  links: { value: string; label: string }[];
}) {
  const { t } = useLocale();
  const { steps, kind } = note;
  const run = kind === 'run';
  function update(index: number, patch: Partial<WorkflowStep>) {
    change({ steps: steps.map((s,i) => i === index ? { ...s, ...patch } : s) });
  }
  function move(index: number, delta: number) {
    const next = [...steps];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    change({ steps: next });
  }
  const empty = { value: '-', label: t('noteUnlinked') };
  return <>
    <details><summary><ChevronDown size={14} />{t('flowSource')}</summary>
      <textarea className="review-path custom-scrollbar" rows={8} value={note.original} readOnly={run}
        aria-label={t('flowSource')} maxLength={200000} onChange={e => change({ original: e.target.value })} />
    </details>
    {run && <strong>{t('run')} · {steps.filter(s => s.done).length} / {steps.length}</strong>}
    {steps.map((step,i) => <div className="review-section" key={i}>
      <div className="review-options">
        {run && <input type="checkbox" aria-label={step.title} checked={step.done} onChange={() => update(i, { done: !step.done })} />}
        {i + 1}. {run ? <strong>{step.title}</strong> : <>
          <input aria-label={t('noteTitle')} className="review-path flex-1 min-w-0" maxLength={256}
            value={step.title} onChange={e => update(i, { title: e.target.value })} />
          <IconButton label={t('noteUp')} disabled={!i} onClick={() => move(i,-1)}><ArrowUp size={14} /></IconButton>
          <IconButton label={t('noteDown')} disabled={i === steps.length - 1} onClick={() => move(i,1)}><ArrowDown size={14} /></IconButton>
          <IconButton label={t('noteRemove')} onClick={() => change({ steps: steps.filter((_,j) => j !== i) })}><X size={14} /></IconButton>
        </>}
      </div>
      <input className="review-path" value={step.file} aria-label={t('flowFile')} placeholder={t('flowFile')} maxLength={1024}
        onChange={e => update(i, { file: e.target.value })} />
      <textarea className="review-path custom-scrollbar" value={step.instruction} aria-label={t('noteText')} placeholder={t('noteText')}
        maxLength={4096} onChange={e => update(i, { instruction: e.target.value })} />
      <div className="review-options">{t('review')}
        <SelectMenu label={t('review')} value={step.check || '-'} options={[empty,...links]}
          onChange={value => update(i, { check: value === '-' ? '' : value })} />
        {run && <>{t('evidence')}<SelectMenu label={t('evidence')} value={String(step.evidence || '-')}
          options={[empty,...captures.map(n => ({ value: String(n.id), label: n.version + ' · ' + n.title }))]}
          onChange={value => update(i, { evidence: value === '-' ? 0 : Number(value) })} /></>}
      </div>
      {run && !!step.evidence && <Evidence project={note.project} id={step.evidence} />}
    </div>)}
    {!run && <button className="action" disabled={steps.length >= 200}
      onClick={() => change({ steps: [...steps, { title: '', file: '', instruction: '', done: false, check: '', evidence: 0 }] })}>
      + {t('reviewSteps')}</button>}
  </>;
}
