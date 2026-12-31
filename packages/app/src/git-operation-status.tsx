import { useGitOperations } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Project } from '@twist/types';
import { Spinner } from '@twist/ui';
import { InlineTip } from './inline-tip';

export function GitOperationStatus({ projects }: { projects: Project[] }) {
  const { t } = useLocale();
  const operations = useGitOperations();
  return operations.map(({ id, title, target, open }) => {
    const project = projects.find(item => item.id === id)?.name;
    const label = [t('gitOperationLog'), project, target, t(title)].filter(Boolean).join(' · ');
    return <InlineTip key={id} label={label}>
      <button type="button" className="status-action shrink-0" aria-haspopup="dialog" aria-label={label} onClick={open}>
        <Spinner size={14} /><span className="max-w-48 truncate">{operations.length > 1 && project && project + ' · '}{t(title)}</span>
      </button>
    </InlineTip>;
  });
}
