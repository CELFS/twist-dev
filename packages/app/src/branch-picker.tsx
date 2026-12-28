import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { LocalBranch, Project } from '@twist/types';
import { Loading, Modal } from '@twist/ui';
import { BranchTree } from './branch-tree';

export function BranchPicker({ project, version, drafts, dirty, dismiss, switchTo }: {
  project: Project; version: string; drafts: boolean; dirty: boolean;
  dismiss: () => void; switchTo: (target: string) => void;
}) {
  const { t } = useLocale();
  const [pending, choose] = useState<LocalBranch>();
  const active = useRef<LocalBranch | undefined>(undefined);
  const { id, version: projectVersion, branch, commit } = project;
  const branches = useQuery({
    queryKey: ['branches', id, projectVersion, version], retry: false, gcTime: 0,
    queryFn: ({ signal }) => workspaceRequest<LocalBranch[]>(routes.git, id,
      { action: 'viewBranches', version, projectVersion }, signal),
  });
  const reason = drafts ? 'branchDrafts' : dirty ? 'branchDirty' : branches.error?.message;
  const target = pending && !reason && !branches.isFetching && branches.data?.includes(pending) &&
    !pending.current && !pending.occupied && pending.name !== branch ? pending : undefined;

  const close = useCallback(() => {
    active.current = undefined;
    dismiss();
  }, [dismiss]);

  useLayoutEffect(() => {
    active.current = target;
    if (!target) choose(undefined);
    return () => { active.current = undefined; };
  }, [target]);
  useLayoutEffect(() => {
    function visibility() { if (document.hidden) close(); }
    window.addEventListener('blur', close);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', close);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [close]);

  return <Modal title={t('switchBranch')} description={project.name + ' · ' + project.path}
    closeLabel={t('close')} onDismiss={close}>
    <div className="flex gap-2 text-sm">
      <span className="muted shrink-0">{t('branchCurrent')}</span>
      <bdi>{branch || commit}</bdi>
    </div>
    {reason ? <p role="status" className="my-3 text-sm">{t(reason)}</p> :
      branches.isFetching ? <Loading label={t('loading')} compact /> :
        <BranchTree items={branches.data ?? []} current={branch} target={target} choose={choose} />}
    <div className="flex gap-2 text-sm" aria-live="polite">
      <span className="muted shrink-0">{t('branchTarget')}</span>
      <bdi key={target?.target} className="custom-scrollbar h-10 min-w-0 overflow-auto" title={target?.name}>{target?.name ?? '—'}</bdi>
    </div>
    <div className="mt-3 flex justify-end gap-2">
      <button type="button" className="action" onClick={close}>{t('cancel')}</button>
      <button type="button" className="action primary" disabled={!target}
        onKeyDown={event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); }}
        onClick={event => {
          if (!target || active.current !== target || event.detail > 1) return;
          close();
          switchTo(target.target);
        }}>{t('confirmBranchSwitch')}</button>
    </div>
  </Modal>;
}
