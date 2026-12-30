import { Disclosure } from './disclosure';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Cloud, CloudUpload, Database, Filter, FolderGit2, GitCompare, Minus, RefreshCw } from 'lucide-react';
import { watchProject, workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { HistoryRefs, Project } from '@twist/types';
import { IconButton, Loading, ResizeHandle, SelectMenu, Spinner, ToggleMenu } from '@twist/ui';
import { useGit, type Git } from './git-panel';
import { TrackingCounts } from './git-directions';
import { ComparisonPicker, HistoryError, HistoryFiles, HistoryList, useCommitHistory, type HistoryView } from './git-history';

export interface HistoryTreeMemory {
  view?: { expanded: boolean; height?: number; selected?: number; allProjects: boolean; hidden: number[] };
  repositories: Set<number>;
}

interface TreeProps extends HistoryView {
  memory: HistoryTreeMemory;
  currentId?: number; projects: Project[]; current: Git; drafts: (id: number) => boolean; visible: boolean;
}

function HistoryPanel({ expanded, hasProjects, height, resize, children }: {
  expanded: boolean; hasProjects: boolean; height?: number; resize: (height: number) => void; children: ReactNode;
}) {
  const { t } = useLocale();
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const min = 84;
  const [{ initial, max }, measure] = useState({ initial: min, max: min });
  useLayoutEffect(() => {
    if (!expanded) return;
    const body = panel.current!.parentElement!;
    const picker = hasProjects ? body.querySelector('.source-picker') : null;
    const update = () => {
      const available = body.clientHeight - (picker?.clientHeight ?? 0);
      measure({ initial: Math.round(body.clientHeight * 0.54), max: Math.max(min, available - min) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(body);
    if (picker) observer.observe(picker);
    return () => observer.disconnect();
  }, [expanded, hasProjects]);
  const value = Math.min(max, Math.max(min, preview ?? height ?? initial));
  return <section className="git-history" id={id} ref={panel}
    style={{ flexBasis: expanded ? value : undefined, transition: preview !== null ? 'none' : undefined }}>
    {expanded && <ResizeHandle label={t('resize', { panel: t('commitHistory') })} target={id} axis="y" reverse
      value={value} min={min} max={max} disabled={max === min} onPreview={setPreview} onCommit={resize} />}
    {children}
  </section>;
}

export function HistoryTree({ currentId, projects, drafts, ...props }: TreeProps) {
  const { t } = useLocale();
  const { memory } = props;
  const [expanded, expand] = useState(memory.view?.expanded ?? false);
  const [height, resize] = useState(memory.view?.height);
  const [selected, select] = useState(memory.view?.selected);
  const scope = useId();
  const [allProjects, setAllProjects] = useState(memory.view?.allProjects ?? false);
  const all = allProjects || currentId === undefined;
  const [hidden, hide] = useState<number[]>(memory.view?.hidden ?? []);
  // Switching sidebar tabs unmounts the tree and its queries. Keep only the view state.
  useLayoutEffect(() => {
    memory.view = { expanded, height, selected, allProjects, hidden };
  }, [memory, expanded, height, selected, allProjects, hidden]);
  const repos = projects.filter(p => !p.git?.scoped && p.state !== 'missing' && (p.branch || p.commit));
  const included = (p: Project) => all ? !hidden.includes(p.id) : p.id === currentId;
  const count = repos.filter(included).length;
  const total = count === repos.length ? count : count + '/' + repos.length;
  function showAll() {
    setAllProjects(true);
    hide([]);
  }
  return <HistoryPanel expanded={expanded} hasProjects={projects.length > 0} height={height} resize={resize}>
    <div className="history-heading">
      <button type="button" className="history-toggle" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <ChevronDown size={14} aria-hidden />{t('commitHistory')}
      </button>
      {expanded && all && !!repos.length && <ToggleMenu disabled={false} trigger={
        <button type="button" className="history-filter" aria-label={t('historyCount', { count: total })}
          title={t('historyCount', { count: total })}>
          <Filter size={12} aria-hidden />{total}
        </button>}
        items={repos.map(p => ({
          label: p.name + ': ' + (p.branch || p.commit), hint: '', id: p.id, checked: !hidden.includes(p.id),
          toggle: () => hide(ids => ids.includes(p.id) ? ids.filter(id => id !== p.id) : [...ids, p.id]),
        }))} action={{ label: t('allRepositories'), run: showAll }} />}
    </div>
    <Disclosure open={expanded} className="history-content">
      <div className="search-scope history-scope" role="radiogroup" aria-label={t('commitHistory')}>
        <label>
          <input className="sr-only" type="radio" name={scope} checked={!all} disabled={currentId === undefined}
            onChange={() => { setAllProjects(false); hide([]); }} />
          {t('currentProject')}
        </label>
        <label>
          <input className="sr-only" type="radio" name={scope} checked={all} onChange={showAll} onClick={() => { if (all) showAll(); }} />
          {t('allProjects')}
        </label>
      </div>
      <div className="history-list custom-scrollbar">
        {!count && <p className="history-note">{t('noRepository')}</p>}
        {repos.map(project => <RepositoryRow key={project.id} {...props} project={project}
          editing={included(project) && drafts(project.id)} hidden={!included(project)} active={selected === project.id}
          select={() => select(project.id)}
          isolate={all ? () => hide(repos.filter(p => p !== project).map(p => p.id)) : undefined} />)}
      </div>
    </Disclosure>
  </HistoryPanel>;
}

interface RowProps extends Omit<TreeProps, 'currentId' | 'projects' | 'drafts'> {
  editing: boolean;
  project: Project; hidden: boolean; active: boolean; select: () => void; isolate?: () => void;
}

function fetchedTime(stamp: number, locale: string) {
  const minutes = Math.floor((Date.now() - stamp) / 60000);
  if (minutes >= 1440 || minutes < 0) return new Intl.DateTimeFormat(locale, { dateStyle: 'short' }).format(stamp);
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
    minutes < 60 ? -minutes : -Math.floor(minutes / 60), minutes < 60 ? 'minute' : 'hour');
}

function RepositoryRow({ project, memory, hidden, active, select, isolate, visible, current, editing, ...view }: RowProps) {
  const { t, i18n } = useLocale();
  const [expanded, expand] = useState(() => memory.repositories.has(project.id));
  useLayoutEffect(() => {
    if (expanded) memory.repositories.add(project.id);
    else memory.repositories.delete(project.id);
  }, [memory, project.id, expanded]);
  const [compare, setCompare] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const live = expanded && visible && !hidden;
  const own = project.id === current.project?.id;
  const other = useGit(!own && visible && !hidden ? project : undefined, live, false, current.restore);
  const git = own ? current : other;
  const { status } = git;
  const history = useCommitHistory(project.id, status?.history, live && !git.stale && !git.busy, true);
  const refs = useQuery({
    queryKey: ['historyRefs', project.id, status?.history, status?.remote, project.tracking, project.fetchedAt],
    enabled: history.ready, retry: false, gcTime: 0, networkMode: 'always',
    queryFn: ({ signal }) => workspaceRequest<HistoryRefs>(routes.git, project.id,
      { action: 'viewHistoryRefs', history: status!.history }, signal),
  });
  const { refetch } = refs;
  useEffect(() => {
    if (history.ready) return watchProject(project.id, () => void refetch());
  }, [history.ready, project.id, refetch]);
  async function refresh() {
    select();
    expand(true);
    if (!live) return;
    setRefreshing(true);
    try {
      await Promise.all([git.refresh(), history.ready && history.query.refetch(), history.ready && refs.refetch()]);
    } finally { setRefreshing(false); }
  }
  if (hidden) return null;
  const Icon = project.parent ? FolderGit2 : Database;
  const branch = project.branch || project.commit;
  const fetched = project.fetchedAt && t('historyFetched', { time: fetchedTime(project.fetchedAt, i18n.language) });
  const tracking = project.branch && project.tracking;
  const pending = tracking && (tracking.behind || tracking.ahead);
  const name = project.name + ': ' + branch;
  return <div>
    <div className="history-line history-repo" data-active={active}>
      <button className="history-summary" aria-expanded={expanded} title={[name, project.path, fetched].filter(Boolean).join('\n')}
        onClick={() => { select(); expand(!expanded); }}>
        <ChevronDown size={13} aria-hidden />{project.gitProgress || (own && git.progress) ? <Spinner size={14} /> : <Icon size={15} aria-hidden />}
        <span className="history-name truncate">{name}</span>
        {fetched && <span className="muted truncate">{fetched}</span>}
      </button>
      <span className="history-tools">
        {isolate && <IconButton label={t('onlyRepository', { name })} onClick={isolate}><Filter size={14} /></IconButton>}
        <IconButton label={t('refreshHistory')} loading={refreshing} disabled={git.busy}
          onClick={refresh}><RefreshCw size={14} /></IconButton>
        {!!refs.data?.bases.length && <IconButton label={t('branchComparison')} aria-pressed={compare}
          onClick={() => { select(); setCompare(!compare); }}><GitCompare size={15} /></IconButton>}
      </span>
      {!!pending && <TrackingCounts git={git} drafts={editing} disabled={!visible} />}
    </div>
    {!expanded && git.error && <HistoryError message={git.error} retry={refresh} />}
    <Disclosure open={expanded}><div className="history-children" key={status?.history}>
      {git.error && <HistoryError message={git.error} retry={refresh} />}
      {!status && !git.error && <Loading compact label={t('loading')} />}
      {status && <>
        {refs.error && <HistoryError message={refs.error.message} retry={() => refs.refetch()} />}
        {refs.data && !refs.error && <BranchState {...view} refs={refs.data} git={git} project={project} editing={editing}
          ready={history.ready} compare={compare} toggle={() => setCompare(!compare)} />}
        <div className="history-line history-branch muted">
          <Minus size={14} aria-hidden />
          <span className="truncate">{[t('historyBranch', { branch }), fetched].filter(Boolean).join(' · ')}</span>
        </div>
        <HistoryList {...view} history={history} refs={refs.error ? undefined : refs.data}
          git={git} project={project} editing={editing} />
      </>}
    </div></Disclosure>
  </div>;
}

interface BranchProps extends HistoryView {
  editing: boolean;
  project: Project; git: Git; refs: HistoryRefs; ready: boolean; compare: boolean; toggle: () => void;
}

function BranchState({ project, git, refs, ready, compare, toggle, editing, ...view }: BranchProps) {
  const { t } = useLocale();
  const [remote, choose] = useState('');
  const [comparison, compareWith] = useState('');
  const { head, hash, files, remote: config, history } = git.status!;
  const targets = config?.targets ?? [];
  const target = targets.find(item => item.upstream) ?? targets.find(item => item.name === remote) ??
    targets.find(item => item.preferred && item.publish) ??
    targets.find(item => item.publish && refs.bases.some(base => base.remote === item.name)) ??
    targets.find(item => item.publish) ?? targets[0];
  const base = comparison ? refs.bases.find(item => item.target === comparison) :
    refs.bases.find(item => item.remote === '' || (target && item.remote === target.name));
  const tracked = refs.upstream;
  const counts = target?.upstream ? target.counts : project.tracking?.upstream === tracked ? project.tracking : undefined;
  const alreadyExists = target && Object.values(refs.labels).some(names => names.includes(target.name + '/' + head));
  const publish = !tracked && config?.unpublished && target?.publish && target.version && !alreadyExists &&
    project.branch === head && project.commit === hash && !project.tracking && !files.some(file => file.conflict);
  const label = base && t('compareBranches', { branch: head === '(detached)' ? hash : head, base: base.name });
  const busy = git.progress?.action === 'publishBranch' && git.progress.remote === target?.name;
  if (!hash) return null;
  return <>
    {!tracked && config?.unpublished && targets.length > 1 && target &&
      <SelectMenu label={t('remote')} value={target.name} disabled={!ready} onChange={choose}
        options={targets.map(item => ({ label: item.name, value: item.name }))} />}
    {publish && <button type="button" className="history-line history-publish" disabled={!ready || busy} aria-busy={busy}
      onClick={event => {
        if (event.detail <= 1 && target.version) git.run({ action: 'publishBranch', remote: target.name, version: target.version });
      }}>
      {busy ? <Spinner size={14} /> : <CloudUpload size={15} className="accent" aria-hidden />}
      <span className="truncate">{t('publishTo', { branch: head, remote: target.name })}</span>
    </button>}
    {tracked && <div className="history-line history-cloud">
      <Cloud size={15} aria-hidden />
      <span className="truncate">{counts && !counts.ahead && !counts.behind ? t('historySynced', { upstream: tracked }) : tracked}</span>
      {project.tracking?.upstream === tracked && !!(project.tracking.ahead || project.tracking.behind) &&
        <TrackingCounts git={git} drafts={editing} disabled={!ready} zeros />}
    </div>}
    {!!refs.bases.length && <button className="history-line history-compare" title={label} aria-expanded={compare} onClick={toggle}>
      <ChevronDown size={13} aria-hidden /><GitCompare size={15} aria-hidden /><span className="truncate">{label ?? t('compareTarget')}</span>
    </button>}
    {compare && !!refs.bases.length && <ComparisonPicker bases={refs.bases} value={base?.target ?? t('compareTarget')}
      disabled={!ready} choose={compareWith} />}
    <Disclosure open={!!base && compare}>{base && <HistoryFiles {...view} id={project.id} history={history} enabled={ready}
      label={label!} target={base.target} logPage="" />}</Disclosure>
  </>;
}
