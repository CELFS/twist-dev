import { useState } from 'react';
import { useLocale } from '@twist/i18n';
import type { ProjectGroup, Selection } from '@twist/types';
import { useGroupDestination } from './group-destination';

export function ProjectCandidates({ selection, busy, confirm, groups, initial }: {
  selection: Selection & { workspace: boolean }; busy: boolean; confirm: (indexes: number[], group: string) => void;
  groups?: ProjectGroup[]; initial?: string;
}) {
  const { t } = useLocale();
  const target = useGroupDestination(groups ?? [], busy, initial);
  const [checked, setChecked] = useState<number[]>(!selection.workspace && selection.folders.length === 1 &&
    !selection.folders[0]?.duplicate && !selection.folders[0]?.invalid ? [0] : []);
  return <>
    <div className="candidates custom-scrollbar">
      {selection.folders.map((item, i) => (
        <label key={i}>
          <input type="checkbox" disabled={busy || item.duplicate || item.invalid} checked={checked.includes(i)}
            onChange={e => setChecked(e.target.checked ? [...checked, i] : checked.filter(n => n !== i))} />
          <span>{item.name} {item.duplicate && t('duplicate')}
            {item.invalid && <span className="error">{t(item.badWorkspace ? 'badWorkspace' : 'unavailable')}</span>}
            <small>{item.path}</small>
            {item.git && <small>{t(item.git.linked ? 'linkedRoot' : 'gitRoot')} · {item.git.root} · {item.branch}</small>}
            {item.git?.scoped && <small>{t('scopedChanges')}</small>}
          </span>
        </label>
      ))}
    </div>
    {selection.folders.some(f => f.git && !f.git.scoped) && <p className="muted text-xs">{t('rootWorktreesHint')}</p>}
    {groups && target.field}
    <button className="action primary" disabled={busy || !checked.length || (!!groups && !target.valid)}
      onClick={() => confirm(checked, target.name)}>
      {t('importProjects')} ({checked.length})
    </button>
  </>;
}
