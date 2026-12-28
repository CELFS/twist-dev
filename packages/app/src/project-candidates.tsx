import { useState } from 'react';
import { useLocale } from '@twist/i18n';
import type { Selection } from '@twist/types';

export function ProjectCandidates({ selection, busy, confirm }: {
  selection: Selection & { workspace: boolean }; busy: boolean; confirm: (indexes: number[]) => void;
}) {
  const { t } = useLocale();
  const [checked, setChecked] = useState<number[]>(!selection.workspace && selection.folders.length === 1 &&
    !selection.folders[0]?.duplicate ? [0] : []);
  return <>
    <div className="candidates custom-scrollbar">
      {selection.folders.map((item, i) => (
        <label key={i}>
          <input type="checkbox" disabled={busy || item.duplicate} checked={checked.includes(i)}
            onChange={e => setChecked(e.target.checked ? [...checked, i] : checked.filter(n => n !== i))} />
          <span>{item.name} {item.duplicate && t('duplicate')}<small>{item.path}</small></span>
        </label>
      ))}
    </div>
    <button className="action primary" disabled={busy || !checked.length}
      onClick={() => confirm(checked)}>
      {t('importProjects')} ({checked.length})
    </button>
  </>;
}
