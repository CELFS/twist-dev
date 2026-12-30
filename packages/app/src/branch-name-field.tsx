import { useId, useMemo } from 'react';
import { Folder } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { GraphBranch } from '@twist/types';
import { SelectMenu } from '@twist/ui';

function branchFolders(branches: GraphBranch[]) {
  const folders = new Set<string>();
  for (const { local, name } of branches) {
    if (!local) continue;
    for (let slash = name.indexOf('/'); slash >= 0; slash = name.indexOf('/', slash + 1)) {
      folders.add(name.slice(0, slash + 1));
    }
  }
  return [...folders];
}

export function BranchNameField({ branches, prefix, setPrefix, name, rename }: {
  branches: GraphBranch[]; prefix: string; setPrefix: (prefix: string) => void;
  name: string; rename: (name: string) => void;
}) {
  const { t } = useLocale();
  const id = useId();
  const folders = useMemo(() => branchFolders(branches), [branches]);
  return <div className="graph-action-field graph-branch-name">
    <label htmlFor={id}>{t('graphBranchName')}</label>
    <div>
      {!!folders.length && <SelectMenu label={t('graphBranchFolder')} value={prefix} onChange={setPrefix}
        options={[{ value: '', label: t('graphNoPrefix') },
          ...folders.map(value => ({ value, label: value, leading: <Folder size={14} aria-hidden /> }))]} />}
      <input id={id} type="text" autoFocus value={name} onChange={event => rename(event.target.value)} />
    </div>
  </div>;
}
