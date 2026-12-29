import { useState } from 'react';
import { useLocale } from '@twist/i18n';
import type { Project, ProjectGroup } from '@twist/types';
import { Modal } from '@twist/ui';
import { useGroupDestination } from './group-destination';

export function MoveProjects({ groups, projects, disabled, error, close, move }: {
  groups: ProjectGroup[]; projects: Project[]; disabled: boolean; error: string; close: () => void;
  move: (ids: number[], group: string) => void;
}) {
  const { t } = useLocale();
  const [checked, setChecked] = useState<number[]>([]);
  const { name, valid, field } = useGroupDestination(groups, disabled);
  const rows = new Map(projects.filter(p => !p.parent).map(p => [p.id, p]));
  const ids = groups.flatMap(g => g.name === name ? [] : g.ids.filter(id => rows.has(id) && checked.includes(id)));
  return <Modal title={t('moveProjects')} description={t('moveProjectsHint')} closeLabel={t('close')} onDismiss={close}>
    <div className="candidates custom-scrollbar">
      {groups.map(g => g.ids.length > 0 && <section key={g.name}>
        <strong>{g.name || t('ungrouped')}</strong>
        {g.ids.map(id => {
          const project = rows.get(id);
          return project && <label key={id}>
            <input type="checkbox" disabled={disabled} checked={checked.includes(id)}
              onChange={e => setChecked(e.target.checked ? [...checked, id] : checked.filter(n => n !== id))} />
            <span>{project.name}<small>{project.path}</small></span>
          </label>;
        })}
      </section>)}
    </div>
    {field}
    {error && <p className="error" role="alert">{error}</p>}
    <button type="button" className="action primary ml-auto" disabled={disabled || !valid || !ids.length}
      onClick={() => move(ids, name)}>{t(name ? 'moveProjects' : 'ungroupProjects')} ({ids.length})</button>
  </Modal>;
}
