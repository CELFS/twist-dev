import { useState } from 'react';
import { useLocale } from '@twist/i18n';
import type { ProjectGroup } from '@twist/types';
import { SelectMenu } from '@twist/ui';

export function useGroupDestination(groups: ProjectGroup[], disabled: boolean, initial = '') {
  const { t } = useLocale();
  const [target, choose] = useState<string | null>(initial);
  const [value, edit] = useState('');
  const name = target ?? value.trim();
  const exists = groups.some(g => g.name === name);
  const valid = target === null ? !!name && !exists && !/[\x00-\x1f\x7f]/.test(name) : exists;
  const field = <div className="group-destination project-form">
    <div>{t('group')}
      <SelectMenu label={t('group')} disabled={disabled}
        value={target === null ? '+' : '=' + target} onChange={key => choose(key === '+' ? null : key.slice(1))}
        options={[...groups.map(g => ({ value: '=' + g.name, label: g.name || t('ungrouped') })),
          { value: '+', label: t('createGroup') }]} />
    </div>
    {target === null && <label>{t('groupName')}
      <input autoFocus maxLength={80} disabled={disabled} value={value} onChange={e => edit(e.target.value)} />
      {name && exists && <span className="error">{t('groupExists')}</span>}
    </label>}
  </div>;
  return { name, valid, field };
}
