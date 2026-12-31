import { useState } from 'react';
import { Folder, GitBranch, Trash2, TriangleAlert } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { GraphBranch, Project } from '@twist/types';
import { Modal } from '@twist/ui';
import { BranchNameField } from './branch-name-field';

export function LocalBranchDialog({ action, branch, branches, project, drafts, ready, dismiss, submit }: {
  action: 'renameBranch' | 'deleteBranch'; branch: GraphBranch; branches: GraphBranch[]; project: Project;
  drafts: boolean; ready: boolean; dismiss: () => void;
  submit: (change: { action: 'renameBranch'; name: string } | { action: 'deleteBranch' }) => void;
}) {
  const { t } = useLocale();
  const split = branch.name.lastIndexOf('/') + 1;
  const [prefix, setPrefix] = useState(branch.name.slice(0, split));
  const [name, rename] = useState(branch.name.slice(split));
  const next = prefix + name;
  const issue = !ready ? 'staleGit' : drafts ? 'branchDrafts' : '';
  const blocked = !!issue || !branch.local;

  if (action === 'deleteBranch') return <Modal title={t(action)} description={t('deleteBranchHint')}
    closeLabel={t('close')} onDismiss={dismiss}>
    <TriangleAlert className="discard-warning" size={44} aria-hidden />
    <div className="discard-files custom-scrollbar" data-single="true">
      <ul><li><GitBranch aria-hidden /><div><bdi>{branch.name}</bdi><code>{branch.oid.slice(0, 8)}</code></div></li></ul>
    </div>
    <div className="discard-location muted"><span><Folder size={14} aria-hidden />{project.name}</span></div>
    {issue && <p role="status" className="error mb-3 text-sm">{t(issue)}</p>}
    <div className="discard-actions">
      <button type="button" className="action" autoFocus onClick={dismiss}>{t('cancel')}</button>
      <button type="button" className="action error" disabled={blocked || branch.current}
        onClick={event => { if (event.detail <= 1) submit({ action }); }}><Trash2 size={15} aria-hidden />{t(action)}</button>
    </div>
  </Modal>;

  const duplicate = next !== branch.name && branches.some(item => item.local && item.name === next);
  return <Modal title={t(action)} description={project.name + ' · ' + project.path} closeLabel={t('close')} onDismiss={dismiss}>
    <div className="graph-action-panel">
      <div className="graph-action-field">
        <GitBranch size={15} aria-hidden className="shrink-0" />
        <span className="muted shrink-0">{t('localBranch')}</span><bdi>{branch.name}</bdi>
        <code className="muted">{branch.oid.slice(0, 8)}</code>
      </div>
      <BranchNameField branches={branches} duplicate={duplicate} prefix={prefix} setPrefix={setPrefix} name={name} rename={rename} />
      {issue && <p role="status" className="muted">{t(issue)}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="action" onClick={dismiss}>{t('cancel')}</button>
        <button type="button" className="action primary" disabled={blocked || duplicate || next === branch.name || !name.trim()}
          onClick={event => { if (event.detail <= 1) submit({ action, name: next }); }}>{t(action)}</button>
      </div>
    </div>
  </Modal>;
}
