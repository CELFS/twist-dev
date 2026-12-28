import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, ChevronLeft, ChevronRight, Cloud, GitBranch, RefreshCw, Tag } from 'lucide-react';
import { workspaceRequest, watchProject } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphPage, Project } from '@twist/types';
import { IconButton, Loading, SelectMenu } from '@twist/ui';
import { HistoryError, OutgoingIcon, outgoingIds } from './git-history';
import { GraphFiles, type GraphFileView } from './graph-files';
import { graphLanes } from './graph-lanes';
import { TrackingCounts } from './git-directions';
import type { Git } from './git-panel';
import './graph.css';

interface Anchor { page: number; lanes: string[]; colors?: number[]; revision?: string; oid?: string }
interface Mark extends Anchor { group: string; oid: string }
const first: Anchor = { page: 0, lanes: [] };
function read<T>(storage: Storage, key: string, empty: T): T {
  try { return JSON.parse(storage.getItem(key) || 'null') ?? empty; }
  catch { return empty; }
}
function x(lane: number) { return lane * 14 + 9; }
function ink(color: number) { return 'var(--graph-' + color + ')'; }

export function CommitGraph({ project, history, paused, open, saved, link, git, drafts }: GraphFileView & {
  git: Git; drafts: boolean;
  project: Project; history?: string; paused: boolean;
}) {
  const { t, i18n } = useLocale();
  const key = 'twist.graph:' + project.path;
  const [anchor, move] = useState(() => read(sessionStorage, key, first));
  const [marks, save] = useState<Mark[]>(() => read(localStorage, key, []));
  const [group, choose] = useState('');
  const [name, rename] = useState('');
  const [bookmarks, toggle] = useState(false);
  const [error, setError] = useState('');
  const trailKey = key + ':pages';
  const [pages] = useState(() => new Map<number, Anchor>(read<[number, Anchor][]>(sessionStorage, trailKey, [])));
  const trail = useRef(pages);
  const scroll = useRef<HTMLDivElement>(null);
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
  const current = !changed && data?.entries.find(item => item.oid === oid);
  const graph = useMemo(() => {
    try { return graphLanes(data?.entries ?? [], lanes, colors); } catch { return undefined; }
  }, [data, lanes, colors]);
  useEffect(() => {
    if (!history || paused) return;
    return watchProject(id, () => { void query.refetch(); });
  }, [id, history, paused, page]);
  useEffect(() => {
    if (changed) {
      trail.current.clear();
      try { sessionStorage.removeItem(trailKey); } catch {}
      move(first);
      return;
    }
    if (!data) return;
    try { sessionStorage.setItem(key, JSON.stringify({ ...anchor, revision: data.revision })); } catch {}
    const selected = scroll.current?.querySelector('[aria-current="true"]');
    if (selected) selected.scrollIntoView({ block: 'nearest' });
    else if (scroll.current) scroll.current.scrollTop = 0;
  }, [changed, anchor, data, key]);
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
      <strong className="truncate" title={project.name}>{project.branch || project.commit}</strong>
      {tracking && <><span className="truncate" title={tracking.upstream}>{tracking.upstream}</span>
        <TrackingCounts git={git} drafts={drafts} disabled={paused} zeros /></>}
      <IconButton label={t('graphMarks')} aria-expanded={bookmarks} onClick={() => toggle(!bookmarks)}><Bookmark size={15} /></IconButton>
      <IconButton label={t('refresh')} disabled={paused || !history} loading={query.isFetching} onClick={() => {
        if (page) move(first); else void query.refetch();
      }}><RefreshCw size={14} /></IconButton>
      <IconButton label={t('graphPrev')} disabled={!page || query.isFetching} onClick={() => move(trail.current.get(page - 1) ?? first)}><ChevronLeft size={15} /></IconButton>
      <span>{page + 1}</span>
      <IconButton label={t('graphNext')} disabled={paused || query.isFetching || !data?.more || !graph || changed} onClick={() => {
        trail.current.set(page, { ...anchor, revision: data!.revision });
        if (trail.current.size > 256) trail.current.delete(trail.current.keys().next().value!);
        try { sessionStorage.setItem(trailKey, JSON.stringify([...trail.current])); } catch {}
        move({ page: page + 1, lanes: graph!.next, colors: graph!.colors, revision: data!.revision });
      }}><ChevronRight size={15} /></IconButton>
    </div>
    {bookmarks && <div className="graph-marks custom-scrollbar">
      <SelectMenu label={t('graphMarks')} value={group} onChange={value => { choose(value); rename(''); }} options={[
        { value: '', label: t('graphAllMarks') }, ...groups.filter(Boolean).map(value => ({ value, label: value })),
      ]} />
      <input maxLength={50} value={name} aria-label={t('graphGroup')} placeholder={t('graphGroup')} onChange={event => rename(event.target.value)} />
      {marks.filter(m => !group || m.group === group).map(m => <div key={m.oid} className="flex items-center gap-1">
        <button type="button" className="action" title={m.oid} onClick={() => {
          if (data?.entries.some(row => row.oid === m.oid)) move({ ...anchor, oid: m.oid });
          else if (m.revision === data?.revision) move(m);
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
      <div ref={scroll} className="graph-rows custom-scrollbar">
        {data.entries.map((entry, index) => {
          const { lane, edges, continuing, color } = graph.rows[index]!;
          const marked = marks.some(m => m.oid === entry.oid);
          const time = new Date(entry.time).toLocaleString(i18n.language);
          return <div className="graph-line" key={entry.oid} aria-current={oid === entry.oid}>
            <button type="button" className="graph-node" disabled={paused}
              title={[entry.subject, entry.author, time, entry.oid].join(' · ')}
              onClick={() => move({ page, lanes, colors, revision: data.revision, oid: entry.oid === oid ? undefined : entry.oid })}>
              <svg aria-hidden width={graph.width * 14 + 4} height={28}>
                {continuing && <path d={'M' + x(lane) + ' 0v14'} stroke={ink(color)} />}
                {edges.map(({ from, to, merge, color: stroke }, n) => {
                  const y = from === lane ? 14 : 0;
                  return <path key={n} fill="none" stroke={ink(stroke)} strokeWidth={merge ? 2 : 1.5}
                    d={'M' + x(from) + ' ' + y + ' C' + x(from) + ' 23 ' + x(to) + ' 18 ' + x(to) + ' 28'} />;
                })}
                <circle cx={x(lane)} cy="14" r={entry.head ? 5 : 3.5} fill={ink(color)} />
              </svg>
              {outgoing?.has(entry.oid) && <OutgoingIcon />}
              {entry.labels.map(label => {
                const Icon = label.kind === 'heads' ? GitBranch : label.kind === 'remotes' ? Cloud : Tag;
                return <span key={label.kind + label.name} className="graph-ref" title={label.name}><Icon size={12} />{label.name}</span>;
              })}
              <span className="truncate flex-1">{entry.subject || entry.oid.slice(0, 8)}</span>
              <span className="muted truncate graph-author">{entry.author} · {time}</span>
              <code className="muted">{entry.oid.slice(0, 8)}</code>
            </button>
            <IconButton label={t(marked ? 'unmarkCommit' : 'markCommit')} aria-pressed={marked}
              onClick={() => mark(entry.oid)}><Bookmark size={13} fill={marked ? 'currentColor' : 'none'} /></IconButton>
          </div>;
        })}
      </div>}
    {current && history && <GraphFiles key={current.oid} id={id} history={history} target={current.target} logPage={'g' + page}
      title={[current.oid.slice(0, 8), current.subject, current.author].join(' · ')} label={current.subject}
      enabled={!paused} link={link} open={open}
      saved={saved?.selection.project === id && saved.selection.target === current.target && saved.selection.history === history ? saved : undefined} />}
    </div>
  </section>;
}
