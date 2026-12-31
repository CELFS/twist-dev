import { CommandWorkspace, copyText, useContextMenu } from './context-menu';
import { writeClipboard } from './copy-gesture';
import { InlineTip } from './inline-tip';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Search, Bookmark, Copy, GitCompare, RefreshCw, Tag, X } from 'lucide-react';
import { workspaceRequest, watchProject } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphAnchor as Anchor, GraphEndpoint as Endpoint, GraphBoundary, GraphBranch, GraphEntry, GraphPage, LocalBranch, Project, ProjectView } from '@twist/types';
import { IconButton, Loading, SelectMenu } from '@twist/ui';
import { ComparisonPicker, HistoryError, OutgoingIcon, outgoingIds } from './git-history';
import { GraphFiles, type GraphFileView } from './graph-files';
import { GraphComparison, GraphRef, GraphSync, branchSummary, type Comparison } from './graph-branches';
import { useGraphCheckout } from './graph-checkout';
import { useGraphBranchMenu } from './graph-branch-menu';
import { GraphActions, type GraphActionsProps } from './graph-actions';
import { BranchTree, GraphTable, GraphTools } from './graph-browser';
import { GraphSearch, findCommit } from './graph-search';
import { graphContinuations } from './graph-lanes';
import { GraphTimeline, type Boundary } from './graph-timeline';
import './graph.css';

const trailLimit = 256;
interface Mark extends Anchor { group: string; oid: string }
const first: Anchor = { page: 0, lanes: [] };
function read<T>(storage: Storage, key: string, empty: T): T {
  try { return JSON.parse(storage.getItem(key) || 'null') ?? empty; }
  catch { return empty; }
}
function ink(color: number) { return 'var(--graph-' + color + ')'; }

export function CommitGraph({ memory, project, history, paused, open, saved, link, actions, target }: GraphFileView & {
  actions: GraphActionsProps;
  target?: { history: string; oid: string; graphRange?: boolean };
  memory: Pick<ProjectView, 'graph' | 'graphTop' | 'graphLayout'>;
  project: Project; history?: string; paused: boolean;
}) {
  const { t, i18n } = useLocale();
  const menu = useContextMenu<GraphEntry>('commit');
  const { notify } = useContext(CommandWorkspace)!;
  const key = 'twist.graph:' + project.path;
  const pendingTarget = useRef(target && target.history === history ? target : undefined);
  const [anchor, move] = useState<Anchor>(() => {
    const saved = memory.graph ?? read(sessionStorage, key, first);
    // An editor selection belongs to HEAD, even if the last graph filtered another branch.
    // A diff can also refer to a commit reachable only from a remote branch.
    const scope = saved.scope?.slice(0, 2);
    return pendingTarget.current ? { ...first, scope: pendingTarget.current.graphRange ? scope?.replace('l', 'a') : scope } : { ...saved };
  });
  const [scope, setScope] = useState(anchor.scope ?? 'ta');
  const suffix = scope === 'ta' ? '' : '@' + scope;
  const layout = memory.graphLayout;
  const [tree, showTree] = useState(layout?.tree ?? true);
  const [error, setError] = useState('');
  const foldersKey = 'twist.graphFolders:' + project.path;
  const [closed, setClosed] = useState(() => new Set(layout?.closed ?? read<string[]>(localStorage, foldersKey, [])));
  const [treeWidth, resizeTree] = useState(layout?.treeWidth);
  const [compact, condense] = useState(layout?.compact ?? false);
  const [sizes, resize] = useState<Record<string, number>>(layout?.sizes ?? {});
  const rowHeight = compact ? 22 : 28;
  const [jumping, setJumping] = useState(false);
  const scan = useRef<AbortController>(undefined);
  const dates = useMemo(() => {
    const time = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const date = new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' });
    const full = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long', timeStyle: 'long' });
    return { time, date, full };
  }, [i18n.language]);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  function shortTime(date: Date) {
    const day = date.toDateString();
    const prefix = day === today.toDateString() ? t('graphToday') :
      day === yesterday.toDateString() ? t('graphYesterday') : dates.date.format(date);
    return prefix + ' ' + dates.time.format(date);
  }
  const [marks, save] = useState<Mark[]>(() => read(localStorage, key, []));
  const [group, choose] = useState('');
  const [name, rename] = useState('');
  const [searching, search] = useState(layout?.search !== undefined);
  const [text, edit] = useState(layout?.search ?? '');
  useLayoutEffect(() => {
    memory.graphLayout = { tree, treeWidth, closed: [...closed], compact, sizes, search: searching ? text : undefined };
  }, [memory, tree, treeWidth, closed, compact, sizes, searching, text]);
  useEffect(() => {
    try { localStorage.setItem(foldersKey, JSON.stringify([...closed])); }
    catch { setError('saveFailed'); }
  }, [foldersKey, closed]);
  const [bookmarks, toggle] = useState(false);
  const trailKey = key + ':pages';
  const [pages] = useState(() => new Map<number, Boundary>(read<[number, Boundary][]>(sessionStorage, trailKey, [])));
  const trail = useRef(pages);
  // A click changes the selection, not the origin of the scrolling window.
  const [seed, setSeed] = useState(anchor);
  const [jump, reset] = useState(0);
  const [picked, pick] = useState<GraphEntry>();
  const viewport = useRef(anchor.viewport);
  const revision = useRef(anchor.revision);
  function locate(next: Anchor) {
    viewport.current = undefined;
    revision.current = next.revision;
    memory.graphTop = undefined;
    setSeed(next);
    pick(undefined);
    move(next);
    reset(value => value + 1);
  }
  const { id, tracking } = project;
  const { page, lanes, colors, oid } = anchor;
  const query = useQuery<GraphPage>({
    queryKey: ['graph', id, history, tracking, project.fetchedAt, scope, seed.page],
    // Keep the clicked tree row mounted while the first click loads a different page.
    placeholderData: (previous, prior) => prior?.queryKey[1] === id && prior.queryKey[2] === history &&
      prior.queryKey[5] === scope ? previous : undefined,
    enabled: !!history && !paused, retry: false, gcTime: 0, networkMode: 'always',
    queryFn: ({ signal }) => workspaceRequest<GraphPage>(routes.git, id,
      { action: 'viewGraph', version: history!, scope, page: String(seed.page) }, signal),
  });
  const data = query.isPlaceholderData ? undefined : query.data;
  const outgoing = useMemo(() => outgoingIds(tracking, data), [tracking, data]);
  const changed = !!data && !!revision.current && revision.current !== data.revision;
  const current = !changed && !query.error && (picked?.oid === oid ? picked : data?.entries.find(item => item.oid === oid));
  const branches = useMemo(() => {
    const list = data?.branches ?? [];
    return {
      head: list.find(item => item.current), bases: list.filter(item => item.relation),
      labels: new Map(list.map(item => [(item.local ? 'heads/' : 'remotes/') + item.name, item])),
      targets: new Map(list.map(item => [item.target, item])),
      summaries: new Map(list.map(item => [item.target, branchSummary(item, t)])),
    };
  }, [data, t, i18n.language]);
  function priority(label: GraphEntry['labels'][number]) {
    if (label.kind === 'heads' && label.name === branches.head?.name) return 0;
    return label.kind === 'remotes' ? 1 : label.kind === 'heads' ? 2 : 3;
  }
  const head = branches.head?.name ?? (project.branch || project.commit);
  const selected = anchor.base && branches.targets.get(anchor.base);
  const base = !changed && !query.error && selected &&
    (anchor.sync ? anchor.sync === selected.sync?.target : selected.relation) ? selected : undefined;
  const pair = anchor.pair;
  const destination = { slot: 'h', name: head, target: history!, local: true, commit: !project.branch };
  const commit = current ? { slot: String(page), name: current.oid.slice(0, 10), target: current.target,
    local: false, commit: true } : undefined;
  const options = new Map<string, Endpoint>();
  if (pair && data) {
    for (const item of [commit, pair.from, pair.to, destination]) if (item) options.set(item.target, item);
    for (const { name, target, local } of branches.bases) options.set(target, { name, target, local, slot: 'b' });
  }
  const endpoints = new Set<GraphBranch>();
  for (const item of [pair?.from, pair?.to]) {
    if (!item || item.commit) continue;
    const branch = item.slot === 'h' ? branches.head : branches.targets.get(item.target);
    if (branch) endpoints.add(branch);
  }
  if (base) endpoints.add(base);
  const direction = pair?.from && pair.from.name + ' → ' + pair.to.name;
  const comparison = pair?.from && direction && data && !changed && !query.error ? {
    target: pair.from.target, logPage: 'c' + pair.from.slot + ':' + pair.to.slot + ':' + pair.to.target + suffix,
    label: direction, title: direction,
  } : undefined;
  const details = pair ? comparison : current ? {
    target: current.target, logPage: 'g' + page + suffix, label: current.subject,
    title: [current.oid.slice(0, 8), current.subject, current.author].join(' · '),
  } : undefined;
  function branchTrack(page: number) {
    const resumed = anchor.viewport?.page ?? anchor.page;
    const continued = !!anchor.track && resumed <= page;
    let tip = continued ? anchor.track : current ? current.oid : base?.oid;
    if (!tip) return;
    for (let i = Math.max(continued ? resumed : 0, page - trailLimit); i < page; i++) {
      const boundary = trail.current.get(i);
      if (boundary && boundary.revision === data?.revision) tip = boundary.next?.[tip] ?? tip;
    }
    return tip;
  }
  function compare(selection: Comparison) {
    if (!data || changed || paused || query.error) return;
    setError('');
    move({ page, lanes, colors, revision: data.revision, ...selection,
      viewport: anchor.viewport, track: selection.base === anchor.base ? anchor.track : undefined });
  }
  const fetched = project.fetchedAt ? t('historyFetched', { time: shortTime(new Date(project.fetchedAt)) }) :
    t('graphFetchUnknown');
  useEffect(() => {
    if (!history || paused) return;
    return watchProject(id, () => { void query.refetch(); });
  }, [id, history, paused, seed.page, scope]);
  function rememberPage({ page, lanes, colors, revision }: Boundary, entries: GraphEntry[]) {
    const tips = oid && entries.some(item => item.oid === oid) ? [...lanes, oid] : lanes;
    trail.current.set(page, { page, lanes, colors, revision, next: graphContinuations(entries, tips) });
    if (trail.current.size > trailLimit) trail.current.delete(trail.current.keys().next().value!);
  }
  useLayoutEffect(() => {
    if (changed || (data && !query.error && anchor.base && !base)) {
      trail.current.clear();
      memory.graph = undefined;
      try { sessionStorage.removeItem(trailKey); } catch {}
      if (pair || anchor.base) setError('comparisonMoved');
      locate(first);
      return;
    }
    if (!data || query.error) return;
    revision.current = data.revision;
    const { sync, side, rangePage, commit, track } = anchor;
    memory.graph = { scope: scope === 'ta' ? undefined : scope, page, lanes, colors, oid, base: anchor.base, sync, side, rangePage, commit, track, pair,
      viewport: viewport.current, revision: data.revision };
    if (viewport.current) memory.graph.track = branchTrack(viewport.current.page);
    try { sessionStorage.setItem(key, JSON.stringify(memory.graph)); } catch {}
  }, [changed, anchor, data, key, query.error, base, pair]);
  useLayoutEffect(() => {
    if (!data || changed) return;
    rememberPage({ ...seed, revision: data.revision }, data.entries);
    return () => {
      try {
        if (memory.graph) sessionStorage.setItem(key, JSON.stringify(memory.graph));
        sessionStorage.setItem(trailKey, JSON.stringify([...trail.current]));
      } catch {}
    };
  }, [data, changed, seed, trailKey]);
  function position(boundary: GraphBoundary, top: number) {
    viewport.current = boundary;
    if (memory.graph && memory.graph.viewport !== boundary) {
      memory.graph.viewport = boundary;
      memory.graph.track = branchTrack(boundary.page);
    }
    // Keep the saved offset in standard-row pixels when leaving compact view.
    memory.graphTop = top * 28 / rowHeight;
  }
  function select(boundary: GraphBoundary, entry?: GraphEntry) {
    pick(entry);
    move({ ...boundary, pair, revision: data!.revision, oid: entry?.oid });
  }
  function store(next: Mark[]) {
    try { localStorage.setItem(key, JSON.stringify(next)); save(next); setError(''); }
    catch { setError('saveFailed'); }
  }
  const groups = [...new Set(marks.map(m => m.group))];
  function mark(hash: string, boundary: GraphBoundary = { page, lanes, colors }) {
    setError('');
    const existing = marks.find(m => m.oid === hash);
    if (existing) {
      store(marks.filter(m => m !== existing));
      if (existing.group === group && !marks.some(m => m !== existing && m.group === group)) choose('');
    }
    else store([...marks, { group: name.trim() || group, oid: hash, ...boundary, revision: data?.revision }]);
  }
  useLayoutEffect(() => () => scan.current?.abort(), [scope, history, data?.revision, paused, anchor, id]);
  async function jumpTo(hash: string) {
    if (!history || !data || paused) return;
    scan.current?.abort();
    const controller = scan.current = new AbortController();
    setJumping(true);
    setError('');
    try {
      const hit = await findCommit(id, history, scope, hash, { ...first, offset: 0, revision: data.revision },
        rememberPage, controller.signal, true);
      if (controller.signal.aborted) return;
      if (hit) locate({ ...hit.boundary, oid: hit.oid, pair });
      else setError('noMatches');
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'gitFailed');
    } finally {
      if (scan.current === controller) setJumping(false);
    }
  }
  useEffect(() => {
    const next = pendingTarget.current;
    if (!next || !data || paused) return;
    pendingTarget.current = undefined;
    if (history !== next.history || changed || query.error) return;
    if (data.entries.some(entry => entry.oid === next.oid)) locate({ ...first, revision: data.revision, oid: next.oid });
    else void jumpTo(next.oid);
  }, [history, data, paused, changed, query.error]);
  function change(next: string) {
    if (next === scope) return;
    trail.current.clear();
    setError('');
    setScope(next);
    locate(first);
  }
  const filter = { scope, branches: data?.branches ?? [], disabled: paused || !history || changed, change };
  const checkout = useGraphCheckout(actions, setError, changed || !!query.error, data?.revision);
  function switchBranch(branch: GraphBranch, items?: LocalBranch[]) {
    scan.current?.abort();
    setJumping(false);
    void checkout.start(branch, items);
  }
  const branchMenu = useGraphBranchMenu({ actions, project, history, scope, change, locate: jumpTo, compare,
    data: filter.disabled || query.error ? undefined : data, checkout: switchBranch, report: setError });
  return <section className="commit-graph">
    {checkout.dialog}
    {branchMenu.popup}
    {branchMenu.dialog}
    {menu.popup(({ oid, subject }) => ({
      copyFullHash: () => copyText(oid, notify, id),
      copyShortHash: () => copyText(oid.slice(0, 8), notify, id),
      copySubject: !!subject && (() => copyText(subject, notify, id)),
      copyCommitLine: () => copyText([oid.slice(0, 8), subject].filter(Boolean).join(' '), notify, id),
    }))}
    <div className="graph-heading graph-toolbar custom-scrollbar">
      <GraphActions {...actions} branches={filter.branches} />
      <div className="graph-head">
        <strong className="truncate" title={head}>{head}</strong>
        {branches.head && !changed && !query.error && <IconButton label={t('copyBranchName')}
          onClick={async () => {
            try {
              await writeClipboard(head);
              notify('fileCopied', '', id);
            } catch { notify('copyFailed', '', id); }
          }}><Copy size={14} aria-hidden /></IconButton>}
      </div>
      {scope[1] === 'a' && branches.head && !query.error && !changed && <>
        {branches.head.upstream && <span className="truncate" title={branches.head.upstream.name}>{branches.head.upstream.name}</span>}
        <GraphSync branch={branches.head} choose={compare} disabled={paused} />
      </>}
      {!pair && !!project.commit && <ComparisonPicker bases={branches.bases} value={anchor.base ?? ''} custom
        summary={target => branches.summaries.get(target)!}
        disabled={paused || changed || !history || !data || !!query.error} choose={target => {
          if (target !== 'custom') return compare({ base: target });
          if (!data || !history) return;
          setError('');
          move({ page, lanes, colors, revision: data.revision, oid, pair: { from: commit, to: destination } });
        }}
        trigger={<button type="button" className="icon-button" aria-label={t('compareRevisions')} title={t('compareRevisions')}>
          <GitCompare size={15} aria-hidden />
        </button>} />}
      {(base || pair) && <IconButton label={t('closeComparison')} disabled={paused}
        onClick={() => pair ? move({ ...anchor, pair: undefined }) : compare({})}><X size={14} /></IconButton>}
      <IconButton label={t('findCommit')} aria-expanded={searching} onClick={() => search(!searching)}><Search size={15} /></IconButton>
      <IconButton label={t('graphMarks')} aria-expanded={bookmarks} onClick={() => toggle(!bookmarks)}><Bookmark size={15} /></IconButton>
      <IconButton label={t('refresh')} disabled={paused || !history} loading={query.isFetching} onClick={() => {
        setError('');
        locate(first);
        if (!seed.page) void query.refetch();
      }}><RefreshCw size={14} /></IconButton>
    </div>
    {!!actions.git.error && <p role="alert" className="error">{t(actions.git.error)}</p>}
    <GraphTools {...filter} tags={data?.tags ?? []} tree={tree} toggleTree={() => showTree(!tree)}
      compact={compact} toggleCompact={() => condense(!compact)} jump={jumpTo} pending={jumping} />
    {scope[1] === 'a' && <div className="graph-freshness muted">
      <span>{t('graphScope')}</span><span>{t('graphSnapshot')} · {fetched}</span>
    </div>}
    {searching && history && <GraphSearch text={text} edit={edit} key={history + scope} scope={scope} id={id} selection={anchor} version={history} revision={data?.revision}
      disabled={paused || changed || !!query.error} remember={rememberPage} close={() => search(false)}
      locate={(boundary, oid) => {
        setError('');
        try { sessionStorage.setItem(trailKey, JSON.stringify([...trail.current])); } catch {}
        locate({ ...boundary, oid, pair });
      }} />}
    {pair && data && !changed && !query.error && <div className="graph-heading">
      <ComparisonPicker label={t('compareFrom')} bases={[...options.values()]} value={pair.from?.target ?? t('compareFrom')}
        disabled={paused} choose={target => move({ ...anchor, pair: { ...pair, from: options.get(target)! } })} />
      <IconButton label={t('reverseComparison')} disabled={!pair.from || paused}
        onClick={() => move({ ...anchor, pair: { from: pair.to, to: pair.from! } })}><ArrowLeftRight size={14} /></IconButton>
      <ComparisonPicker label={t('compareTo')} bases={[...options.values()]} value={pair.to.target}
        disabled={paused} choose={target => move({ ...anchor, pair: { ...pair, to: options.get(target)! } })} />
      <span className="muted">{t('compareCommitHint')}</span>
    </div>}
    {bookmarks && <div className="graph-marks custom-scrollbar">
      <SelectMenu label={t('graphMarks')} value={group} onChange={value => { choose(value); rename(''); }} options={[
        { value: '', label: t('graphAllMarks') }, ...groups.filter(Boolean).map(value => ({ value, label: value })),
      ]} />
      <input maxLength={50} value={name} aria-label={t('graphGroup')} placeholder={t('graphGroup')} onChange={event => rename(event.target.value)} />
      {marks.filter(m => !group || m.group === group).map(m => <div key={m.oid} className="flex items-center gap-1">
        <button type="button" className="action" title={m.oid} disabled={paused || !data || changed || !!query.error} onClick={() => {
          setError('');
          if (data?.entries.some(row => row.oid === m.oid)) locate({ pair, page: seed.page, lanes: seed.lanes, colors: seed.colors, revision: data.revision, oid: m.oid });
          else if (m.revision === data?.revision) locate({ page: m.page, lanes: m.lanes, colors: m.colors, oid: m.oid, revision: m.revision, pair });
          else setError('graphMoved');
        }}>{m.group} · {m.oid.slice(0, 8)}</button>
        <IconButton label={t('unmarkCommit')} onClick={() => mark(m.oid)}><Bookmark size={13} fill="currentColor" /></IconButton>
      </div>)}
    </div>}
    {error && <p role="alert" className="error">{t(error)}</p>}
    <div className="graph-browser">
      {tree && <BranchTree {...filter} branches={query.data?.branches ?? []} checkout={switchBranch}
        bindMenu={branchMenu.bind} closed={closed} setClosed={setClosed} jump={jumpTo} width={treeWidth} resize={resizeTree} />}
      <div className="graph-body">
        <GraphTable sizes={sizes} resize={resize} revision={data?.revision}>
          {(graphWidth, fitLabels) => query.error ? <HistoryError message={query.error.message} retry={() => query.refetch()} /> :
            !data || changed || !history ? <Loading label={t('loading')} /> :
            !data.entries.length ? <p className="empty">{t('noCommits')}</p> :
            <GraphTimeline scope={scope} rowHeight={rowHeight} key={history + ':' + data.revision + ':' + jump} id={id} version={history} data={data}
              seed={{ page: seed.page, lanes: seed.lanes, colors: seed.colors }} resume={viewport.current}
              offset={memory.graphTop === undefined ? undefined : memory.graphTop * rowHeight / 28}
              selected={oid} paused={paused} trail={trail.current} remember={rememberPage} track={branchTrack} position={position} select={select}>
              {(entry, boundary, graph, index, step) => {
                const { lane, edges, continuing, color } = graph.rows[index]!;
                const marked = marks.some(m => m.oid === entry.oid);
                const time = new Date(entry.time);
                const center = rowHeight / 2;
                // Fit the lanes between the outer node margins without scaling circles or strokes.
                const margin = 9;
                const width = Math.min(graphWidth - 6, (graph.width - 1) * 14 + 2 * margin);
                const spacing = (width - 2 * margin) / Math.max(1, graph.width - 1);
                const x = (lane: number) => margin + lane * spacing;
                return <>
                  <svg aria-hidden width={width} height={rowHeight}>
                    {continuing && <path d={'M' + x(lane) + ' 0v' + center} stroke={ink(color)} strokeWidth={1.5} />}
                    {edges.map(({ from, to, merge, color: stroke }, n) => {
                      const y = from === lane ? center : 0;
                      return <path key={n} fill="none" stroke={ink(stroke)} strokeWidth={merge ? 2 : 1.5}
                        d={'M' + x(from) + ' ' + y + ' C' + x(from) + ' ' + (rowHeight - 5) + ' ' + x(to) + ' ' + (center + 4) + ' ' + x(to) + ' ' + rowHeight} />;
                    })}
                    {entry.oid === oid && <circle cx={x(lane)} cy={center} r={6.5} fill="none" stroke={ink(color)} />}
                    <circle cx={x(lane)} cy={center} r={entry.head ? 5 : 3.5} fill={ink(color)} />
                  </svg>
                  <div className="graph-description" {...menu.bind(entry)}>
                    {outgoing?.has(entry.oid) && <OutgoingIcon />}
                    {!!entry.labels.length && <div ref={fitLabels} className="graph-pills no-scrollbar">
                      {entry.labels.toSorted((a, b) => priority(a) - priority(b)).map(label => {
                        const key = label.kind + '/' + label.name;
                        const branch = branches.labels.get(key);
                        return branch ? <GraphRef key={key} branch={branch} head={head} choose={compare} disabled={paused}
                          selected={endpoints.has(branch)} linked={!endpoints.has(branch) && [...endpoints].some(item =>
                            item.upstream?.target === branch.target || branch.upstream?.target === item.target)} /> :
                          <InlineTip key={key} label={label.name}><span className="graph-ref"><Tag size={12} /><span className="truncate">{label.name}</span></span></InlineTip>;
                      })}
                    </div>}
                    <InlineTip label={[entry.subject, entry.labels.map(item => item.name).join(' · '),
                      entry.author + ' · ' + dates.full.format(time), entry.oid].filter(Boolean).join('\n')}>
                    <button type="button" className="graph-node" disabled={paused}
                      onKeyDown={step}
                      onClick={() => select(boundary, entry.oid === oid ? undefined : entry)}>
                      <span className="truncate flex-1">{entry.subject || entry.oid.slice(0, 8)}</span>
                    </button></InlineTip>
                  </div>
                  <code className="muted truncate" title={entry.oid}>{entry.oid.slice(0, 8)}</code>
                  <span className="muted truncate" title={entry.author}>{entry.author}</span>
                  <time className="muted truncate" title={dates.full.format(time)}>{shortTime(time)}</time>
                  <IconButton label={t(marked ? 'unmarkCommit' : 'markCommit')} aria-pressed={marked}
                    onClick={() => mark(entry.oid, boundary)}><Bookmark size={13} fill={marked ? 'currentColor' : 'none'} /></IconButton>
                </>;
              }}
            </GraphTimeline>}
        </GraphTable>
        {details && history && <GraphFiles key={details.target + details.logPage} id={id} history={history} {...details}
          enabled={!paused} link={link} open={open}
          saved={saved?.selection.project === id && saved.selection.target === details.target && saved.selection.logPage === details.logPage && saved.selection.history === history ? saved : undefined} />}
        {base && history && <GraphComparison branch={base} head={head} id={id} history={history} selection={anchor}
          choose={compare} disabled={paused} saved={saved} open={open} link={link} />}
      </div>
    </div>
  </section>;
}
