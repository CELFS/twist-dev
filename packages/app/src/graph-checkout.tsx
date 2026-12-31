import { useLayoutEffect, useRef, useState } from 'react';
import { Cloud, GitBranch } from 'lucide-react';
import { reportGitError, workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphBranch, LocalBranch } from '@twist/types';
import { Modal } from '@twist/ui';
import { graphActionsReady, type GraphActionsProps } from './graph-actions';

interface TrackingRequest {
  branch: LocalBranch; version: string; projectVersion: string; revision?: string;
}

export function checkoutBranch(items: LocalBranch[], ref: GraphBranch) {
  // A tracking branch can have a different name and tip from the clicked remote ref.
  return items.find(item => item.name === ref.name && (item.checkout === undefined) === ref.local && item.refOid === ref.oid);
}

export function useGraphCheckout({ git, drafts }: GraphActionsProps, clear: () => void, invalid: boolean, revision?: string) {
  const { t } = useLocale();
  const [pending, confirm] = useState<TrackingRequest>();
  const request = useRef<AbortController>(undefined);
  const { project, status } = git;
  const id = project?.id;
  const version = status?.history;
  const projectVersion = project?.version;
  const ready = graphActionsReady(git) && !invalid;
  useLayoutEffect(() => () => request.current?.abort(), [id, version, projectVersion, drafts, ready]);

  function submit({ branch, version, projectVersion }: TrackingRequest) {
    confirm(undefined);
    git.run({ action: 'switchBranch', target: branch.target, version, projectVersion });
  }

  async function start(ref: GraphBranch, loaded?: LocalBranch[]) {
    request.current?.abort();
    if (ref.current || !ready || !id || !version || !projectVersion) return;
    if (drafts) return reportGitError(id, 'branchDrafts');
    clear();
    const controller = request.current = new AbortController();
    try {
      const items = loaded ?? await workspaceRequest<LocalBranch[]>(routes.git, id,
        { action: 'viewBranches', version, projectVersion }, controller.signal);
      if (controller.signal.aborted) return;
      const branch = checkoutBranch(items, ref);
      if (!branch) return reportGitError(id, 'staleGit');
      if (branch.current) return;
      if (branch.unavailable) {
        const conflict = items.some(item => !item.checkout && item.name === branch.checkout);
        return reportGitError(id, conflict ? 'graphTrackingConflict' : 'branchAmbiguous');
      }
      if (branch.occupied) return reportGitError(id, 'branchOccupied');
      const action = { branch, version, projectVersion, revision: loaded && revision };
      if (branch.create) confirm(action);
      else submit(action);
    } catch (error) {
      if (!controller.signal.aborted) reportGitError(id, error);
    }
  }

  const close = () => confirm(undefined);
  const stale = !ready || pending?.version !== version || pending?.projectVersion !== projectVersion ||
    (pending?.revision !== undefined && pending.revision !== revision);
  const dialog = pending && project && status && <Modal title={t('graphTrackBranch')}
    description={project.name + ' · ' + status.head + ' · ' + status.hash}
    closeLabel={t('close')} onDismiss={close} onOverlayClick={close}>
    <div className="graph-action-panel">
      <div className="graph-action-field"><Cloud size={15} aria-hidden className="shrink-0" />
        <span className="muted shrink-0">{t('remoteBranch')}</span><bdi>{pending.branch.name}</bdi>
      </div>
      <div className="graph-action-field"><GitBranch size={15} aria-hidden className="shrink-0" />
        <span className="muted shrink-0">{t('localBranch')}</span><bdi>{pending.branch.checkout}</bdi>
      </div>
      {(stale || drafts || !!status.files.length) &&
        <p role="status" className="muted">{t(stale ? 'staleGit' : drafts ? 'branchDrafts' : 'carryChanges')}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="action" onClick={close}>{t('cancel')}</button>
        <button type="button" className="action primary" disabled={stale || drafts}
          onClick={event => { if (!stale && !drafts && event.detail <= 1) submit(pending); }}>{t('graphCreateAndSwitch')}</button>
      </div>
    </div>
  </Modal>;
  return { start, dialog };
}
