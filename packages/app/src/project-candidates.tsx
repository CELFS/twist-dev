import { useState, type ReactNode } from 'react';
import { Folder, FolderGit2, GitBranch } from 'lucide-react';
import { InlineTip } from './inline-tip';
import { useLocale } from '@twist/i18n';
import type { Candidate, ProjectGroup, Selection } from '@twist/types';
import { useGroupDestination } from './group-destination';

interface ImportProps {
  selection: Selection; busy: boolean; confirm: (indexes: number[], group: string) => void;
  groups?: ProjectGroup[]; initial?: string;
}

export function CandidateDetails({ item, busy, reveal, checkbox }: {
  item: Candidate; busy: boolean; reveal: () => void; checkbox?: ReactNode;
}) {
  const { t } = useLocale();
  const { git, branch, path } = item;
  const name = <strong>{item.name}</strong>;
  const directory = <><Folder size={14} aria-hidden /><bdi>{path}</bdi></>;
  return <div className="candidate">
    <div className="candidate-heading">
      {checkbox ? <label>{checkbox}{name}</label> : name}
      {item.duplicate && <span className="candidate-duplicate">{t('duplicate')}</span>}
      {item.invalid && <span className="error">{t(item.badWorkspace ? 'badWorkspace' : 'unavailable')}</span>}
    </div>
    {path && (item.canReveal ? <InlineTip label={t('openFolder')}>
      <button type="button" className="candidate-directory" disabled={busy} onClick={reveal}
        aria-label={t('openFolder') + ' · ' + path}>{directory}</button>
    </InlineTip> : <span className="candidate-directory">{directory}</span>)}
    {git && <div className="candidate-git">
      <InlineTip label={t(git.scoped ? 'scopedChanges' : 'rootWorktreesHint')}>
        <span tabIndex={0}><FolderGit2 size={14} aria-hidden />{t(git.linked ? 'linkedRoot' : 'gitRoot')}</span>
      </InlineTip>
      {git.root !== path && <bdi>{git.root}</bdi>}
      {branch && <span className="candidate-branch"><GitBranch size={14} aria-hidden /><bdi>{branch}</bdi></span>}
    </div>}
    {git?.scoped && <small>{t('scopedChanges')}</small>}
  </div>;
}

export function ProjectImportActions({ busy, confirm, groups, initial, indexes, label }: ImportProps & {
  indexes: number[]; label: string;
}) {
  const target = useGroupDestination(groups ?? [], busy, initial);
  return <>
    {groups && target.field}
    <button className="action primary" disabled={busy || !indexes.length || (!!groups && !target.valid)}
      onClick={() => confirm(indexes, target.name)}>
      {label}
    </button>
  </>;
}

export function ProjectCandidates(props: ImportProps & { selection: Selection & { workspace: boolean }; reveal: (index: number) => void }) {
  const { t } = useLocale();
  const { selection, busy } = props;
  const [checked, setChecked] = useState<number[]>(!selection.workspace && selection.folders.length === 1 &&
    !selection.folders[0]?.duplicate && !selection.folders[0]?.invalid ? [0] : []);
  return <>
    <div className="candidates custom-scrollbar">
      {selection.folders.map((item, i) => (
        <CandidateDetails key={i} item={item} busy={busy} reveal={() => props.reveal(i)} checkbox={
          <input type="checkbox" disabled={busy || item.duplicate || item.invalid} checked={checked.includes(i)}
            onChange={e => setChecked(e.target.checked ? [...checked, i] : checked.filter(n => n !== i))} />
        } />
      ))}
    </div>
    <ProjectImportActions {...props} indexes={checked} label={t('importProjects') + ' (' + checked.length + ')'} />
  </>;
}
