import { useState } from 'react';
import { useLocale } from '@twist/i18n';
import type { Candidate, ProjectGroup, Selection } from '@twist/types';
import { useGroupDestination } from './group-destination';

interface ImportProps {
  selection: Selection; busy: boolean; confirm: (indexes: number[], group: string) => void;
  groups?: ProjectGroup[]; initial?: string;
}

export function CandidateDetails({ item }: { item: Candidate }) {
  const { t } = useLocale();
  return <span>{item.name} {item.duplicate && <span className="candidate-duplicate">{t('duplicate')}</span>}
    {item.invalid && <span className="error">{t(item.badWorkspace ? 'badWorkspace' : 'unavailable')}</span>}
    <small>{item.path}</small>
    {item.git && <small>{t(item.git.linked ? 'linkedRoot' : 'gitRoot')} · {item.git.root} · {item.branch}</small>}
    {item.git?.scoped && <small>{t('scopedChanges')}</small>}
  </span>;
}

export function ProjectImportActions({ selection, busy, confirm, groups, initial, indexes, label }: ImportProps & {
  indexes: number[]; label: string;
}) {
  const { t } = useLocale();
  const target = useGroupDestination(groups ?? [], busy, initial);
  return <>
    {selection.folders.some(f => f.git && !f.git.scoped) && <p className="muted text-xs">{t('rootWorktreesHint')}</p>}
    {groups && target.field}
    <button className="action primary" disabled={busy || !indexes.length || (!!groups && !target.valid)}
      onClick={() => confirm(indexes, target.name)}>
      {label}
    </button>
  </>;
}

export function ProjectCandidates(props: ImportProps & { selection: Selection & { workspace: boolean } }) {
  const { t } = useLocale();
  const { selection, busy } = props;
  const [checked, setChecked] = useState<number[]>(!selection.workspace && selection.folders.length === 1 &&
    !selection.folders[0]?.duplicate && !selection.folders[0]?.invalid ? [0] : []);
  return <>
    <div className="candidates custom-scrollbar">
      {selection.folders.map((item, i) => (
        <label key={i}>
          <input type="checkbox" disabled={busy || item.duplicate || item.invalid} checked={checked.includes(i)}
            onChange={e => setChecked(e.target.checked ? [...checked, i] : checked.filter(n => n !== i))} />
          <CandidateDetails item={item} />
        </label>
      ))}
    </div>
    <ProjectImportActions {...props} indexes={checked} label={t('importProjects') + ' (' + checked.length + ')'} />
  </>;
}
