import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphBranch, GraphPage, LocalBranch, Project } from '@twist/types';
import { linkedWorktrees } from './branch-picker';
import { CommandWorkspace, copyText, useContextMenu } from './context-menu';
import { branchOperationIssue, graphActionsReady, OperationPanel, type GraphActionsProps } from './graph-actions';
import type { Comparison } from './graph-branches';
import { checkoutBranch } from './graph-checkout';
import { LocalBranchDialog } from './local-branch-dialog';

interface BranchTarget {
  branch: GraphBranch; id: number; projectVersion: string; history: string; revision: string;
}

export function useGraphBranchMenu({ actions, project, history, data, scope, change, locate, compare, checkout, report }: {
  actions: GraphActionsProps; project: Project; history?: string; data?: GraphPage; scope: string;
  change: (scope: string) => void; locate: (oid: string) => void; compare: (selection: Comparison) => void;
  checkout: (branch: GraphBranch, items: LocalBranch[]) => void; report: (message: string) => void;
}) {
  const { t } = useLocale();
  const { notify } = useContext(CommandWorkspace)!;
  const { git, projects, jump, drafts } = actions;
  const { status } = git;
  const { id, version: projectVersion } = project;
  const menu = useContextMenu<BranchTarget>('graphBranch');
  const [loaded, setLoaded] = useState<{ target: BranchTarget; items: LocalBranch[] }>();
  const [operation, show] = useState<{ target: BranchTarget } & (
    { panel: 'branch' | 'graphMerge' } | { panel: 'renameBranch' | 'deleteBranch'; token: string }
  )>();
  const ready = graphActionsReady(git) && git.project?.id === id && git.project.version === projectVersion &&
    status?.history === history;

  function valid(target: BranchTarget) {
    const { branch } = target;
    return target.id === id && target.projectVersion === projectVersion && target.history === history &&
      data?.revision === target.revision && data.branches.some(item => item.refId === branch.refId &&
        item.target === branch.target && item.oid === branch.oid && item.sync?.target === branch.sync?.target);
  }
  const active = menu.value && valid(menu.value) ? menu.value : undefined;
  const live = useRef<BranchTarget>(undefined);
  useLayoutEffect(() => {
    live.current = active;
    if (menu.value && !active) menu.dismiss();
    return () => { live.current = undefined; };
  }, [menu.value, active]);
  useEffect(() => {
    if (!active || !ready) return;
    const controller = new AbortController();
    workspaceRequest<LocalBranch[]>(routes.git, active.id, {
      action: 'viewBranches', version: active.history, projectVersion: active.projectVersion,
    }, controller.signal).then(items => {
      if (controller.signal.aborted || live.current !== active) return;
      if (!checkoutBranch(items, active.branch)) {
        menu.dismiss();
        return report('staleGit');
      }
      setLoaded({ target: active, items });
    }).catch(error => {
      if (controller.signal.aborted || live.current !== active) return;
      menu.dismiss();
      report(error instanceof Error ? error.message : 'gitFailed');
    });
    return () => {
      controller.abort();
      setLoaded(undefined);
    };
  }, [active, ready, report]);

  function bind(branch: GraphBranch) {
    return history && data ? menu.bind({ branch, id, history, projectVersion, revision: data.revision }) : {};
  }
  const dialog = operation && status && ('token' in operation ?
    <LocalBranchDialog action={operation.panel} branch={operation.target.branch} branches={data?.branches ?? []}
      project={project} drafts={drafts} ready={ready && valid(operation.target)} dismiss={() => show(undefined)}
      submit={edit => {
        if (!ready || drafts || !valid(operation.target)) return;
        const { history: version, projectVersion, branch } = operation.target;
        show(undefined);
        git.run({ ...edit, target: operation.token, version, projectVersion }, result => {
          if (scope.slice(2) !== branch.refId) return;
          if (edit.action === 'deleteBranch') change(scope.slice(0, 2));
          else if (result.refId) change(scope.slice(0, 2) + result.refId);
        });
      }} /> :
    <OperationPanel {...actions} project={project} status={status}
      branches={data?.branches ?? []} panel={operation.panel} initialSource={operation.target.branch.target}
      ready={ready && valid(operation.target)} show={() => show(undefined)} />);
  if (!active || !status || !data) return { bind, dialog };
  const { branch } = active;
  const items = loaded?.target === active ? loaded.items : undefined;
  const resolved = items && checkoutBranch(items, branch);
  const tree = resolved?.occupied && !resolved.unavailable && jump && ready
    ? linkedWorktrees(project, projects).get(resolved.checkout ?? resolved.name) : undefined;
  const canSwitch = ready && !drafts && resolved && !resolved.current && !resolved.unavailable && !resolved.occupied;
  const editable = ready && !drafts && resolved && !resolved.occupied && !resolved.unavailable &&
    resolved.current === branch.current && resolved;
  const current = data.branches.find(item => item.current);
  // ActionMenu restores focus before dispatching non-clipboard commands.
  const run = (command: () => void) => () => { if (live.current === active) command(); };
  const popup = menu.popup(() => ({
    graphLocateTip: run(() => locate(branch.oid)),
    graphFilterBranch: run(() => change(scope.slice(0, 2) + branch.refId)),
    graphCompareCurrent: branch.current ? undefined : !!branch.relation && run(() => compare({ base: branch.target })),
    graphCompareUpstream: !branch.current ? undefined : !!branch.sync && run(() => compare({ base: branch.target, sync: branch.sync?.target })),
    switchBranch: branch.current ? undefined : !!canSwitch && !!items && run(() => checkout(branch, items)),
    jumpWorktree: tree && jump && run(() => jump(tree.id)),
    graphCreateFrom: ready && !branchOperationIssue(true, drafts, status) && run(() => show({ panel: 'branch', target: active })),
    graphMergeIntoCurrent: branch.current ? undefined : ready && !!current && !branchOperationIssue(false, drafts, status, branch, current) &&
      run(() => show({ panel: 'graphMerge', target: active })),
    renameBranch: !branch.local ? undefined : !!editable &&
      run(() => show({ panel: 'renameBranch', target: active, token: editable.target })),
    deleteBranch: !branch.local ? undefined : !branch.current && !!editable &&
      run(() => show({ panel: 'deleteBranch', target: active, token: editable.target })),
    copyBranchName: () => copyText(branch.name, notify, id),
    copyFullHash: () => copyText(branch.oid, notify, id),
    copyShortHash: () => copyText(branch.oid.slice(0, 8), notify, id),
  }), {
    jumpWorktree: tree && t('jumpWorktree', { name: tree.name }),
    switchBranch: resolved?.checkout && !resolved.unavailable
      ? t(resolved.create ? 'branchCreateTracking' : 'branchUseTracking', { name: branch.name, local: resolved.checkout }) : undefined,
  });
  return { bind, popup, dialog };
}
