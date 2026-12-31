import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readGit } from '@twist/client';
import { GitReadError } from './git-read-error';
import { useLocale } from '@twist/i18n';
import type { LocalBranch, Project } from '@twist/types';
import { Choice, Loading, Modal } from '@twist/ui';
import { BranchTree } from './branch-tree';

export function linkedWorktrees(project: Project, projects: Project[]) {
  const { id } = project;
  return new Map(projects.filter(item => item.id !== id && item.state !== 'missing' &&
    (item.parent ?? item.id) === (project.parent ?? id)).map(item => [item.branch, item]));
}

export function BranchPicker({ project, version, drafts, dirty, dismiss, switchTo, projects, jump }: {
  projects: Project[]; jump?: (id: number) => void;
  project: Project; version: string; drafts: boolean; dirty: boolean;
  dismiss: () => void; switchTo: (target: string) => void;
}) {
  const { t } = useLocale();
  const [scope, setScope] = useState<'local' | 'remote'>('local');
  const [filter, search] = useState('');
  const [pending, choose] = useState<LocalBranch>();
  const active = useRef<LocalBranch | undefined>(undefined);
  const { id, version: projectVersion, branch, commit } = project;
  const branches = useQuery({
    queryKey: ['branches', id, projectVersion, version], retry: false, gcTime: 0,
    queryFn: ({ signal }) => readGit<LocalBranch[]>(id,
      { action: 'viewBranches', version, projectVersion }, signal),
  });
  const needle = filter.trim().toLowerCase();
  const items = branches.data?.filter(item => !!item.checkout === (scope === 'remote') &&
    [item.name, item.checkout].some(name => name?.toLowerCase().includes(needle)));
  const links = linkedWorktrees(project, projects);
  const reason = drafts || !!branches.error;
  const target = pending && !reason ? items?.find(item =>
    item.target === pending.target && item.name === pending.name &&
    !item.current && !item.occupied && !item.unavailable && (item.checkout ?? item.name) !== branch) : undefined;
  const readyTarget = branches.fetchStatus === 'idle' ? target : undefined;

  const close = useCallback(() => {
    active.current = undefined;
    dismiss();
  }, [dismiss]);

  useLayoutEffect(() => {
    active.current = readyTarget;
    if (!target) choose(undefined);
    return () => { active.current = undefined; };
  }, [target, readyTarget]);

  return <Modal title={t('switchBranch')} description={project.name + ' · ' + project.path}
    closeLabel={t('close')} onDismiss={close} onOverlayClick={close}>
    <div className="flex gap-2 text-sm">
      <span className="muted shrink-0">{t('branchCurrent')}</span>
      <bdi>{branch || commit}</bdi>
    </div>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Choice label={t('branch')} value={scope} disabled={false} onChange={setScope}
        choices={[{ value: 'local', label: t('localBranch') }, { value: 'remote', label: t('remoteBranch') }]} />
      <input type="search" className="min-w-0 flex-1 rounded border border-[var(--line)] p-1 text-sm"
        aria-label={t('findBranch')} placeholder={t('findBranch')} value={filter} onChange={event => search(event.target.value)} />
    </div>
    {dirty && !reason && <p className="my-2 text-sm">{t('carryChanges')}</p>}
    {drafts && <p role="status" className="my-2 text-sm">{t('branchDrafts')}</p>}
    {branches.error && <GitReadError error={branches.error} />}
    {!items ? !branches.error && <Loading label={t('loading')} compact /> :
      <BranchTree key={scope} items={items} current={items.find(item => item.current)?.name ?? branch}
        filtering={!!needle} blocked={!!reason} target={target} choose={choose} links={links}
        jump={jump && (id => { close(); jump(id); })} />}
    <div className="flex gap-2 text-sm" aria-live="polite">
      <span className="muted shrink-0">{t('branchTarget')}</span>
      <bdi key={target?.target} className="custom-scrollbar h-10 min-w-0 overflow-auto" title={target?.name}>{target?.checkout
        ? t(target.create ? 'branchCreateTracking' : 'branchUseTracking', { name: target.name, local: target.checkout })
        : target?.name ?? '—'}</bdi>
    </div>
    <div className="mt-3 flex justify-end gap-2">
      <button type="button" className="action" onClick={close}>{t('cancel')}</button>
      <button type="button" className="action primary" disabled={!readyTarget}
        onKeyDown={event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); }}
        onClick={event => {
          if (!readyTarget || active.current !== readyTarget || event.detail > 1) return;
          close();
          switchTo(readyTarget.target);
        }}>{t('confirmBranchSwitch')}</button>
    </div>
  </Modal>;
}
