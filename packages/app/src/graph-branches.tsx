import { InlineTip } from './inline-tip';
import { useLayoutEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Cloud, CloudUpload, GitBranch } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphAnchor, GraphBranch, GraphPair, GraphRange } from '@twist/types';
import { IconButton, Loading } from '@twist/ui';
import { GraphFiles, type GraphFileView } from './graph-files';
import { HistoryError } from './git-history';
import './graph.css';

type Translate = ReturnType<typeof useLocale>['t'];
export type Comparison = Pick<GraphAnchor, 'base' | 'sync' | 'side' | 'rangePage' | 'commit'>;

export function relationText(pair: GraphPair | undefined, t: Translate) {
  if (pair?.ahead === undefined || pair.behind === undefined) return t('graphUnknown');
  if (!pair.behind) return t(pair.ahead ? 'graphIncluded' : 'graphSame');
  return t(pair.ahead ? 'graphSplit' : 'graphMissing', { count: pair.behind });
}

export function branchSummary(branch: GraphBranch, t: Translate) {
  const relation = relationText(branch.relation, t);
  if (branch.unpublished) return branch.current ? t('graphUnpublished') : relation + ' · ' + t('graphUnpublished');
  if (!branch.local) return relation;
  const { sync } = branch;
  const status = sync?.ahead === undefined || sync.behind === undefined ? syncText(branch, t) :
    t('historyAhead', { count: sync.ahead }) + ' ' + t('historyBehind', { count: sync.behind });
  return branch.current ? status : relation + ' · ' + status;
}

function syncText(branch: GraphBranch, t: Translate) {
  if (!branch.upstream && !branch.unresolved) return t('graphNoUpstream');
  if (!branch.upstream?.target) return t('graphUnavailable');
  return t('graphUnknown');
}

interface BranchProps {
  branch: GraphBranch; head: string; disabled: boolean; choose: (selection: Comparison) => void;
}

export function GraphSync({ branch, choose, disabled, compact }: Omit<BranchProps, 'head'> & { compact?: boolean }) {
  const { t } = useLocale();
  const { upstream, sync, target } = branch;
  const title = upstream && t('graphTracking', { branch: branch.name, upstream: upstream.name });
  if (!sync || sync.ahead === undefined || sync.behind === undefined) {
    if (compact) return null;
    return <span className="muted" title={title || syncText(branch, t)}>{syncText(branch, t)}</span>;
  }
  return <span className="graph-counts" title={title}>
    {(['ahead', 'behind'] as const).map(side => {
      const count = sync[side]!;
      if (!count && compact) return null;
      const text = t(side === 'ahead' ? 'historyAhead' : 'historyBehind', { count });
      const label = title + ' · ' + t(side === 'ahead' ? 'graphAhead' : 'graphBehind', { count });
      return <button type="button" key={side} disabled={disabled || !count} aria-label={label} title={label}
        onClick={() => choose({ base: target, sync: sync.target, side })}>{text}</button>;
    })}
  </span>;
}

export function GraphRef({ branch, head, choose, disabled, selected, linked }: BranchProps & {
  selected: boolean; linked: boolean;
}) {
  const { t } = useLocale();
  const Icon = branch.unpublished ? CloudUpload : branch.local ? GitBranch : Cloud;
  const status = branch.current ? t('graphCurrent') : relationText(branch.relation, t);
  const title = [branch.current ? branch.name : t('compareBranches', { branch: head, base: branch.name }),
    branch.current && status, branchSummary(branch, t),
    branch.upstream && t('graphTracking', { branch: branch.name, upstream: branch.upstream.name })].filter(Boolean).join('\n');
  return <span className="graph-branch" data-kind={branch.current ? "current" : branch.local ? "local" : "remote"} data-linked={linked} data-selected={selected}>
    <InlineTip label={title}><button type="button" className="graph-ref" disabled={disabled || !(branch.relation || branch.sync)}
      aria-label={title} aria-pressed={selected} onClick={() => choose({ base: branch.target, sync: branch.current ? branch.sync?.target : undefined })}>
      <Icon size={12} aria-hidden /><span className="truncate">{branch.name}</span>
    </button></InlineTip>
    {!!branch.relation?.behind && <button type="button" className="graph-relation" disabled={disabled || !branch.relation}
      data-missing={!!branch.relation?.behind} title={title}
      onClick={() => choose({ base: branch.target, side: branch.relation?.behind ? 'behind' : undefined })}>{status}</button>}
    {branch.local && <GraphSync compact branch={branch} choose={choose} disabled={disabled} />}
  </span>;
}

export function GraphComparison({ branch, head, selection, choose, id, history, disabled, saved, open, link }: GraphFileView & BranchProps & {
  selection: Comparison; id: number; history: string;
}) {
  const { t } = useLocale();
  const { side, sync, rangePage = 0, commit } = selection;
  const pair = (sync ? branch.sync : branch.relation)!;
  const left = sync ? branch.name : head;
  const right = sync ? branch.upstream!.name : branch.name;
  const target = side === 'behind' ? pair.reverse : pair.target;
  const label = t('graphTips', { from: side === 'behind' ? left : right, to: side === 'behind' ? right : left });
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [target, rangePage, side]);
  const range = useQuery({
    queryKey: ['graphRange', id, history, target, rangePage], enabled: !!side && !disabled,
    retry: false, gcTime: 0, staleTime: Infinity, networkMode: 'always',
    queryFn: ({ signal }) => workspaceRequest<GraphRange>(routes.git, id,
      { action: 'viewGraph', version: history, page: String(rangePage), target }, signal),
  });
  const entry = side && !range.error && range.data?.entries.find(item => item.target === commit);
  const details = entry ? {
    target: entry.target, logPage: 'r' + target + rangePage, label: entry.oid.slice(0, 8), title: entry.subject,
  } : { target, logPage: '', label, title: label };
  const split = !!side && !!pair.ahead && !!pair.behind;
  const title = sync ? t('graphTracking', { branch: left, upstream: right }) :
    t('compareBranches', { branch: left, base: right }) + ' · ' + relationText(pair, t);
  return <>
    <div className="graph-comparison custom-scrollbar" data-range-only={split && !commit || undefined} ref={panel}>
      <div className="graph-heading">
        <strong className="truncate" title={title}>{title}</strong>
        {(['ahead', 'behind'] as const).map(direction => {
          const count = pair[direction];
          if (count === undefined) return null;
          const text = t('graphOnly', { branch: direction === 'ahead' ? left : right, count });
          return <button type="button" key={direction} className="graph-only truncate" title={text}
            aria-pressed={side === direction} disabled={!count || disabled}
            onClick={() => choose({ base: branch.target, sync, side: side === direction ? undefined : direction })}>{text}</button>;
        })}
      </div>
      <p className="muted">{pair.sameTree && t('graphSameTree') + ' '}{t('graphReachability')}</p>
      {side && <>
        {range.error ? <HistoryError message={range.error.message} retry={() => range.refetch()} /> :
          !range.data ? <Loading compact label={t('loading')} /> : <>
            <div className="graph-heading">
              {!split && <button className="graph-only truncate" disabled={disabled} aria-pressed={!entry} title={label}
                onClick={() => choose({ ...selection, commit: undefined })}>{label}</button>}
              {(rangePage > 0 || range.data.more) && <>
                <IconButton label={t('graphPrev')} disabled={disabled || !rangePage}
                  onClick={() => choose({ ...selection, rangePage: rangePage - 1, commit: undefined })}><ChevronLeft size={14} /></IconButton>
                <span>{rangePage + 1}</span>
                <IconButton label={t('graphNext')} disabled={disabled || !range.data.more}
                  onClick={() => choose({ ...selection, rangePage: rangePage + 1, commit: undefined })}><ChevronRight size={14} /></IconButton>
              </>}
            </div>
            {range.data.entries.map(item => <button type="button" className="graph-range-item" key={item.target}
              disabled={disabled} aria-pressed={item.target === commit} title={item.oid + ' · ' + item.subject}
              onClick={() => choose({ ...selection, commit: item.target === commit ? undefined : item.target })}>
              <code>{item.oid.slice(0, 8)}</code><span className="truncate">{item.subject}</span>
            </button>)}
          </>}
      </>}
    </div>
    {(!split || entry) && !(commit && range.isPending) && <GraphFiles key={details.target} id={id} history={history} {...details} enabled={!disabled} link={link} open={open}
      saved={saved?.selection.project === id && saved.selection.target === details.target && saved.selection.history === history ? saved : undefined} />}
  </>;
}
