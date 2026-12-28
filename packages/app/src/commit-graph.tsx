import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Search, Bookmark, ChevronLeft, ChevronRight, GitCompare, MoreHorizontal, RefreshCw, Tag, X } from 'lucide-react';
import { workspaceRequest, watchProject } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphAnchor as Anchor, GraphEndpoint as Endpoint, GraphBranch, GraphEntry, GraphPage, Project, ProjectView } from '@twist/types';
import { IconButton, Loading, SelectMenu } from '@twist/ui';
import { ComparisonPicker, HistoryError, OutgoingIcon, outgoingIds } from './git-history';
import { GraphFiles, type GraphFileView } from './graph-files';
import { GraphComparison, GraphRef, GraphSync, branchSummary, type Comparison } from './graph-branches';
import { GraphSearch } from './graph-search';
import { graphContinuations, graphLanes } from './graph-lanes';
import { TrackingCounts } from './git-directions';
import type { Git } from './git-panel';
import './graph.css';

interface Boundary extends Pick<Anchor, 'page' | 'lanes' | 'colors' | 'revision'> { next?: Record<string, string> }
const trailLimit = 256;
interface Mark extends Anchor { group: string; oid: string }
const first: Anchor = { page: 0, lanes: [] };
function read<T>(storage: Storage, key: string, empty: T): T {
  try { return JSON.parse(storage.getItem(key) || 'null') ?? empty; }
  catch { return empty; }
}
function x(lane: number) { return lane * 14 + 9; }
function ink(color: number) { return 'var(--graph-' + color + ')'; }

export function CommitGraph({ memory, project, history, paused, open, saved, link, git, drafts }: GraphFileView & {
  memory: Pick<ProjectView, 'graph' | 'graphTop'>;
  git: Git; drafts: boolean;
  project: Project; history?: string; paused: boolean;
}) {
  const { t, i18n } = useLocale();
  const key = 'twist.graph:' + project.path;
  const [anchor, move] = useState(() => memory.graph ?? read(sessionStorage, key, first));
  const [marks, save] = useState<Mark[]>(() => read(localStorage, key, []));
  const [group, choose] = useState('');
  const [name, rename] = useState('');
  const [actions, showActions] = useState(false);
  const [searching, search] = useState(false);
  const [bookmarks, toggle] = useState(false);
  const [error, setError] = useState('');
  const trailKey = key + ':pages';
  const [pages] = useState(() => new Map<number, Boundary>(read<[number, Boundary][]>(sessionStorage, trailKey, [])));
  const trail = useRef(pages);
  const scroll = useRef<HTMLDivElement>(null);
  const focus = useRef<'first' | 'last' | 'selected' | null>(null);
  const restoring = useRef<AbortController | null>(null);
  const [rebuilding, rebuild] = useState(false);
  const { id, tracking } = project;
  const { page, lanes, colors, oid } = anchor;
  const query = useQuery({
    queryKey: ['graph', id, history, tracking, project.fetchedAt, page],
    enabled: !!history && !paused, retry: false, gcTime: 0, networkMode: 'always',
    queryFn: ({ signal }) => workspaceRequest<GraphPage>(routes.git, id,
      { action: 'viewGraph', version: history!, page: String(page) }, signal),
  });
  const data = query.data;
  const outgoing = useMemo(() => outgoingIds(tracking, data), [tracking, data]);
  const changed = !!data && !!anchor.revision && anchor.revision !== data.revision;
  const current = !changed && !query.error && data?.entries.find(item => item.oid === oid);
  const branches = useMemo(() => {
    const list = data?.branches ?? [];
    return {
      head: list.find(item => item.current), bases: list.filter(item => item.relation),
      labels: new Map(list.map(item => [(item.local ? 'heads/' : 'remotes/') + item.name, item])),
      targets: new Map(list.map(item => [item.target, item])),
      summaries: new Map(list.map(item => [item.target, branchSummary(item, t)])),
    };
  }, [data, t, i18n.language]);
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
    target: pair.from.target, logPage: 'c' + pair.from.slot + ':' + pair.to.slot + ':' + pair.to.target,
    label: direction, title: direction,
  } : undefined;
  const details = pair ? comparison : current ? {
    target: current.target, logPage: 'g' + page, label: current.subject,
    title: [current.oid.slice(0, 8), current.subject, current.author].join(' · '),
  } : undefined;
  function branchTrack(tip: string) {
    for (let i = Math.max(0, page - trailLimit); i < page; i++) {
      const boundary = trail.current.get(i);
      if (boundary && boundary.revision === data?.revision) tip = boundary.next?.[tip] ?? tip;
    }
    return tip;
  }
  const track = current ? current.oid : base ? anchor.track ?? branchTrack(base.oid) : undefined;
  const graph = useMemo(() => {
    try { return graphLanes(data?.entries ?? [], lanes, colors, track); } catch { return undefined; }
  }, [data, lanes, colors, track]);
  function compare(selection: Comparison) {
    if (!data || changed || paused || query.error) return;
    setError('');
    move({ page, lanes, colors, revision: data.revision, ...selection,
      track: selection.base === anchor.base ? anchor.track : undefined });
  }
  const sync = branches.head?.sync;
  const canSync = tracking && branches.head?.upstream?.name === tracking.upstream &&
    sync?.ahead === tracking.ahead && sync.behind === tracking.behind;
  const fetched = project.fetchedAt ? t('historyFetched', { time: new Date(project.fetchedAt).toLocaleString(i18n.language) }) :
    t('graphFetchUnknown');
  useEffect(() => { showActions(false); }, [history, tracking?.upstream]);
  useEffect(() => {
    if (!history || paused) return;
    return watchProject(id, () => { void query.refetch(); });
  }, [id, history, paused, page]);
  useEffect(() => {
    if (changed || (data && !query.error && anchor.base && !base)) {
      focus.current = null;
      trail.current.clear();
      memory.graph = undefined;
      memory.graphTop = undefined;
      try { sessionStorage.removeItem(trailKey); } catch {}
      if (pair || anchor.base) setError('comparisonMoved');
      move(first);
      return;
    }
    if (query.error) focus.current = null;
    if (!data || query.error) return;
    if (focus.current === 'first' || focus.current === 'last') {
      const entry = data.entries.at(focus.current === 'first' ? 0 : -1);
      focus.current = entry ? 'selected' : null;
      if (entry) {
        move({ pair, page, lanes, colors, revision: data.revision, oid: entry.oid });
        return;
      }
    }
    const restore = memory.graph?.page === page && memory.graph.revision === data.revision &&
      memory.graph.oid === oid && memory.graph.base === anchor.base && memory.graphTop !== undefined && !focus.current;
    const { sync, side, rangePage, commit, track } = anchor;
    memory.graph = { page, lanes, colors, oid, base: anchor.base, sync, side, rangePage, commit, track, pair, revision: data.revision };
    try { sessionStorage.setItem(key, JSON.stringify(memory.graph)); } catch {}
    if (restore && scroll.current) {
      scroll.current.scrollTop = memory.graphTop!;
      return;
    }
    const selected = scroll.current?.querySelector('[aria-current="true"]');
    if (selected) {
      if (focus.current) selected.querySelector<HTMLButtonElement>('.graph-node')?.focus({ preventScroll: true });
      selected.scrollIntoView({ block: 'nearest' });
    } else if (base) {
      scroll.current?.querySelector('.graph-branch[data-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else if (scroll.current && !pair) scroll.current.scrollTop = 0;
    memory.graphTop = scroll.current?.scrollTop;
    focus.current = null;
  }, [changed, anchor, data, key, query.error, base, pair]);
  useEffect(() => () => restoring.current?.abort(), [anchor, id, history, paused]);
  function rememberPage({ page, lanes, colors, revision }: Boundary, entries: GraphEntry[]) {
    trail.current.set(page, { page, lanes, colors, revision, next: graphContinuations(entries, lanes) });
    if (trail.current.size > trailLimit) trail.current.delete(trail.current.keys().next().value!);
  }
  async function previousPage(keyboard: boolean) {
    if (!data || !history || !page || paused || query.isFetching || query.error || changed || restoring.current) return;
    const controller = restoring.current = new AbortController();
    const { signal } = controller;
    try {
      // Bookmarks survive a new window, but the page trail is session-local.
      // Rebuild missing lane boundaries from the nearest verified page.
      let previous: Boundary = { ...first, revision: data.revision };
      for (const saved of trail.current.values()) {
        if (saved.page >= previous.page && saved.page < page && saved.revision === data.revision) previous = saved;
      }
      if (previous.page < page - 1) rebuild(true);
      while (previous.page < page - 1) {
        const part = await workspaceRequest<GraphPage>(routes.git, id,
          { action: 'viewGraph', version: history, page: String(previous.page) }, signal);
        if (signal.aborted) return;
        if (!part.more || part.revision !== data.revision) return setError('graphMoved');
        const layout = graphLanes(part.entries, previous.lanes, previous.colors);
        rememberPage(previous, part.entries);
        previous = { page: previous.page + 1, lanes: layout.next, colors: layout.colors, revision: part.revision };
      }
      setError('');
      focus.current = keyboard ? 'last' : null;
      // The commit range has its own pagination. Restore only the graph boundary from the trail.
      move({ ...(base ? anchor : {}), pair, page: previous.page, lanes: previous.lanes, colors: previous.colors,
        revision: data.revision, track: undefined });
    } catch {
      if (!signal.aborted) setError('graphMoved');
    } finally {
      restoring.current = null;
      rebuild(false);
    }
  }
  function nextPage() {
    if (!data?.more || !graph || paused || query.isFetching || query.error || changed) return;
    rememberPage({ ...anchor, revision: data.revision }, data.entries);
    try { sessionStorage.setItem(trailKey, JSON.stringify([...trail.current])); } catch {}
    move({ ...(base ? anchor : {}), pair, page: page + 1, lanes: graph.next, colors: graph.colors,
      revision: data.revision, track: base ? graph.track : undefined });
  }
  function step(event: React.KeyboardEvent, index: number) {
    if (!data || paused || changed || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const destination = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 :
      event.key === 'Home' ? 0 : event.key === 'End' ? data.entries.length - 1 : undefined;
    if (destination === undefined) return;
    event.preventDefault();
    const entry = data.entries[destination];
    if (entry) {
      focus.current = 'selected';
      move({ pair, page, lanes, colors, revision: data.revision, oid: entry.oid });
    } else if (!query.isFetching) {
      if (destination < 0) {
        void previousPage(true);
      } else if (destination > index && data.more) {
        focus.current = 'first';
        nextPage();
      }
    }
  }
  function store(next: Mark[]) {
    try { localStorage.setItem(key, JSON.stringify(next)); save(next); setError(''); }
    catch { setError('saveFailed'); }
  }
  const groups = [...new Set(marks.map(m => m.group))];
  function mark(hash: string) {
    setError('');
    const existing = marks.find(m => m.oid === hash);
    if (existing) {
      store(marks.filter(m => m !== existing));
      if (existing.group === group && !marks.some(m => m !== existing && m.group === group)) choose('');
    }
    else store([...marks, { group: name.trim() || group, oid: hash, page, lanes, colors, revision: data?.revision }]);
  }
  return <section className="commit-graph">
    <div className="graph-heading">
      <strong className="truncate" title={project.name}>{head}</strong>
      {branches.head && !query.error && !changed && <>
        {branches.head.upstream && <span className="truncate" title={branches.head.upstream.name}>{branches.head.upstream.name}</span>}
        <GraphSync branch={branches.head} choose={compare} disabled={paused} />
        {canSync && !!(tracking.ahead || tracking.behind) && <>
          <IconButton label={t('branchSync')} aria-expanded={actions} onClick={() => showActions(!actions)}>
            <MoreHorizontal size={14} />
          </IconButton>
          {actions && <TrackingCounts git={git} drafts={drafts} disabled={paused} actions />}
        </>}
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
        if (page) move(first); else void query.refetch();
      }}><RefreshCw size={14} /></IconButton>
      <IconButton label={t('graphPrev')} loading={rebuilding} disabled={paused || !page || query.isFetching || !!query.error || changed}
        onClick={() => void previousPage(false)}><ChevronLeft size={15} /></IconButton>
      <span>{page + 1}</span>
      <IconButton label={t('graphNext')} disabled={paused || query.isFetching || !data?.more || !graph || changed || !!query.error}
        onClick={nextPage}><ChevronRight size={15} /></IconButton>
    </div>
    <div className="graph-freshness muted">
      <span>{t('graphScope')}</span><span>{t('graphSnapshot')} · {fetched}</span>
    </div>
    {searching && history && <GraphSearch key={history} id={id} selection={anchor} version={history} revision={data?.revision}
      disabled={paused || changed || !!query.error || rebuilding} remember={rememberPage} close={() => search(false)}
      locate={(boundary, oid) => {
        setError('');
        try { sessionStorage.setItem(trailKey, JSON.stringify([...trail.current])); } catch {}
        move(old => ({ ...boundary, oid, pair: old.pair }));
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
          if (data?.entries.some(row => row.oid === m.oid)) move({ pair, page, lanes, colors, revision: data.revision, oid: m.oid });
          else if (m.revision === data?.revision) move({ ...m, pair });
          else setError('graphMoved');
        }}>{m.group} · {m.oid.slice(0, 8)}</button>
        <IconButton label={t('unmarkCommit')} onClick={() => mark(m.oid)}><Bookmark size={13} fill="currentColor" /></IconButton>
      </div>)}
    </div>}
    {error && <p role="alert" className="error">{t(error)}</p>}
    <div className="graph-body">
    {query.error ? <HistoryError message={query.error.message} retry={() => query.refetch()} /> :
      !data || changed ? <Loading label={t('loading')} /> : !graph ? <p className="error">{t('graphWide')}</p> :
      !data.entries.length ? <p className="empty">{t('noCommits')}</p> :
      <div ref={scroll} className="graph-rows custom-scrollbar" onScroll={event => { memory.graphTop = Math.max(0, event.currentTarget.scrollTop); }}>
        {data.entries.map((entry, index) => {
          const { lane, edges, continuing, color, active } = graph.rows[index]!;
          const marked = marks.some(m => m.oid === entry.oid);
          const time = new Date(entry.time).toLocaleString(i18n.language);
          return <div className="graph-line" key={entry.oid} aria-current={oid === entry.oid}>
            <svg aria-hidden width={graph.width * 14 + 4} height={28}>
              {continuing && <path d={'M' + x(lane) + ' 0v14'} stroke={ink(color)} strokeWidth={active ? 3 : 1.5} />}
              {edges.map(({ from, to, merge, color: stroke, active: lit }, n) => {
                const y = from === lane ? 14 : 0;
                return <path key={n} fill="none" stroke={ink(stroke)} strokeWidth={lit ? 3 : merge ? 2 : 1.5}
                  d={'M' + x(from) + ' ' + y + ' C' + x(from) + ' 23 ' + x(to) + ' 18 ' + x(to) + ' 28'} />;
              })}
              {active && <circle cx={x(lane)} cy="14" r={6.5} fill="none" stroke={ink(color)} />}
              <circle cx={x(lane)} cy="14" r={entry.head ? 5 : 3.5} fill={ink(color)} />
            </svg>
            {outgoing?.has(entry.oid) && <OutgoingIcon />}
            {entry.labels.map(label => {
              const key = label.kind + '/' + label.name;
              const branch = branches.labels.get(key);
              return branch ? <GraphRef key={key} branch={branch} head={head} choose={compare} disabled={paused}
                selected={endpoints.has(branch)} linked={!endpoints.has(branch) && [...endpoints].some(item =>
                  item.upstream?.target === branch.target || branch.upstream?.target === item.target)} /> :
                <span key={key} className="graph-ref" title={label.name}><Tag size={12} /><span className="truncate">{label.name}</span></span>;
            })}
            <button type="button" className="graph-node" disabled={paused}
              title={[entry.subject, entry.author, time, entry.oid].join(' · ')}
              onKeyDown={event => step(event, index)}
              onClick={() => move({ pair, page, lanes, colors, revision: data.revision, oid: entry.oid === oid ? undefined : entry.oid })}>
              <span className="truncate flex-1">{entry.subject || entry.oid.slice(0, 8)}</span>
              <span className="muted truncate graph-author">{entry.author} · {time}</span>
              <code className="muted">{entry.oid.slice(0, 8)}</code>
            </button>
            <IconButton label={t(marked ? 'unmarkCommit' : 'markCommit')} aria-pressed={marked}
              onClick={() => mark(entry.oid)}><Bookmark size={13} fill={marked ? 'currentColor' : 'none'} /></IconButton>
          </div>;
        })}
      </div>}
    {details && history && <GraphFiles key={details.target + details.logPage} id={id} history={history} {...details}
      enabled={!paused} link={link} open={open}
      saved={saved?.selection.project === id && saved.selection.target === details.target && saved.selection.logPage === details.logPage && saved.selection.history === history ? saved : undefined} />}
    {base && history && <GraphComparison branch={base} head={head} id={id} history={history} selection={anchor}
      choose={compare} disabled={paused} saved={saved} open={open} link={link} />}
    </div>
  </section>;
}
