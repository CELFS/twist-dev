import { useGitError } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Project } from '@twist/types';
import { Modal } from '@twist/ui';

export function GitErrorDialog({ projects, review }: { projects: Project[]; review: (id: number) => void }) {
  const { t } = useLocale();
  const { failure, dismiss } = useGitError();
  if (!failure) return null;
  const project = projects.find(item => item.id === failure.id);
  const blocked = project && failure.key === 'branchUnsafe';
  return <Modal title={t(blocked ? 'switchBlocked' : 'git')} description={project?.name ?? ''}
    closeLabel={t('close')} onDismiss={dismiss}>
    <pre className="custom-scrollbar mb-3 max-h-[50vh] select-text overflow-auto whitespace-pre-wrap break-words text-sm">{failure.diagnostic ?? t(failure.key)}</pre>
    {blocked && <p className="mb-3 break-all text-sm">{project.path} · {project.branch}</p>}
    <div className="flex justify-end gap-2">
      <button className="action" onClick={dismiss}>{t(blocked ? 'cancel' : 'close')}</button>
      {blocked && <button className="action primary" onClick={() => { dismiss(); review(project.id); }}>{t('reviewChanges')}</button>}
    </div>
  </Modal>;
}
