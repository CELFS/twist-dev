import { lazy, Suspense, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { DiffPosition, GitStatus, GraphPage, HistorySelection, Project } from '@twist/types';
import { IconButton, Loading, Modal } from '@twist/ui';
import { HistoryError } from './git-history';
import type { Comparison } from './graph-branches';

const GraphComparison = lazy(() => import('./graph-branches').then(module => ({ default: module.GraphComparison })));
const DiffView = lazy(() => import('./diff-view').then(module => ({ default: module.DiffView })));

type Side = 'ahead' | 'behind';

function TrackingView({ project, side }: { project: Project; side: Side }) {
  const { t } = useLocale();
  const { id, branch, commit, tracking } = project;
  const [selection, choose] = useState<Comparison>();
  const [file, open] = useState<HistorySelection>();
  const [wrapped, wrap] = useState(false);
  const position = useRef<DiffPosition>({});
  const query = useQuery({
    queryKey: ['trackingView', id, branch, commit, tracking], retry: false, gcTime: 0, networkMode: 'always',
    queryFn: async ({ signal }) => {
      // Collapsed repositories and project rows only read the target on an explicit click.
      const { history, head, hash } = await workspaceRequest<GitStatus>(routes.git, id, { action: 'viewChanges' }, signal);
      const page = await workspaceRequest<GraphPage>(routes.git, id, { action: 'viewGraph', version: history, page: '0' }, signal);
      const current = page.branches.find(item => item.current);
      if (branch !== head || commit !== hash || !tracking || !current?.sync || current.upstream?.name !== tracking.upstream ||
        current.sync.ahead !== tracking.ahead || current.sync.behind !== tracking.behind) throw new Error('staleGit');
      return { current, history };
    },
  });
  if (query.error) return <HistoryError message={query.error.message} retry={() => query.refetch()} />;
  if (!query.data) return <Loading compact label={t('loading')} />;
  const { current, history } = query.data;
  return <Suspense fallback={<Loading compact label={t('loading')} />}>
    <div className="tracking-view graph-body">
      {file ? <DiffView id={id} name={project.name} history={file} close={() => open(undefined)}
        position={position} wrapped={wrapped} toggle={() => wrap(!wrapped)} /> :
        <GraphComparison branch={current} id={id} history={history} head={branch} disabled={false}
          selection={selection ?? { base: current.target, sync: current.sync!.target, side }} choose={choose}
          link={undefined} open={next => { position.current = {}; open(next.selection); }} />}
    </div>
  </Suspense>;
}

export function TrackingCounts({ project, disabled, zeros, numberOnly }: {
  project: Project; disabled?: boolean; zeros?: boolean; numberOnly?: Side;
}) {
  const { t } = useLocale();
  const [side, show] = useState<Side>();
  const { tracking, branch } = project;
  if (!branch || !tracking) return null;
  const label = (key: Side) => t(key === 'ahead' ? 'inspectAhead' : 'inspectBehind', { count: tracking[key] });
  const title = [project.name, branch, tracking.upstream, t('localRefs')].join(' · ');
  return <span className="git-counts">
    {(['behind', 'ahead'] as const).map(key => {
      const count = tracking[key];
      if ((numberOnly && numberOnly !== key) || (!count && !zeros)) return null;
      const Icon = key === 'behind' ? ArrowDown : ArrowUp;
      return <IconButton key={key} className="icon-button git-direction" tipClassName="git-tip" label={label(key) + ' · ' + title}
        disabled={disabled || !count} onClick={event => { event.stopPropagation(); show(key); }}>
        <span>{count}</span>{!numberOnly && <Icon size={14} aria-hidden />}
      </IconButton>;
    })}
    {side && !!tracking[side] && <Modal title={label(side)} description={title} closeLabel={t('close')} onDismiss={() => show(undefined)}>
      <TrackingView key={JSON.stringify([project.id, branch, project.commit, tracking, side])} project={project} side={side} />
    </Modal>}
  </span>;
}
