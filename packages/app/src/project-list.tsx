import { InlineTip } from './inline-tip';
import { writeClipboard } from './copy-gesture';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown, Circle, CircleAlert, CircleCheck, CircleDashed, CircleStop, ClipboardCheck, CloudUpload, Copy, ExternalLink, Folder, FolderOpen, GitBranch,
  Focus, FolderInput, FolderPlus, GripVertical, LockKeyhole, GitGraph, Minus, Terminal, Play, Plus, RotateCw, Settings, Square,
} from 'lucide-react';
import { workspaceRequest, type useProjectAction } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind, PreviewTask, Project, ProjectAction, ProjectGroup, Selection } from '@twist/types';
import { GitOverview } from './git-overview';
import { useGit, useGitWrites } from './git-panel';
import { TrackingCounts } from './git-directions';
import { ActionMenu, IconButton, Loading, SelectMenu, Spinner } from '@twist/ui';
import type { Notify } from './project-notices';
import type { DialogState } from './project-dialog';
import type { useServiceStop } from './service-stop';
import type { Review } from './review-panel';
import { takeProjects, useFileDrop } from './project-drop';
import { MoveProjects } from './move-projects';
import { regroup, withGroup } from './group-order';
import { useFocusDrag } from './focus-drag';
import { useProjectGroups } from './project-groups';
import { ChangeCounts, visibleChanges } from './project-changes';
import { copyText, useContextMenu } from './context-menu';
import { localEnvFile } from './file-tabs';
import './projects.css';

const ProjectDialog = lazy(() => import('./project-dialog').then(module => ({ default: module.ProjectDialog })));

interface OutputActions {
  drafts: (id: number) => boolean;
  notify: Notify;
  openReview: (project: Project) => void;
  review: Review;
  openService: (project: Project) => void;
  hasOutput: (project: Project) => boolean;
  showOutput: (project: Project) => void;
  stopService: ReturnType<typeof useServiceStop>;
  hasShell: (id: number) => boolean;
  terminal: (project?: Project, direct?: boolean) => void;
  openGraph: (project: Project) => void;
}

interface RowProps extends OutputActions {
  gitWrites: ReturnType<typeof useGitWrites>;
  project: Project;
  focusView: boolean;
  sortable?: boolean;
  connected: boolean;
  selected: boolean;
  deselect: () => void;
  select: (tab?: 'files' | 'git') => void;
  disabled: boolean;
  send: (action: ProjectAction, success?: () => void) => void;
  edit: (dialog: DialogState) => void;
  children?: React.ReactNode;
  onDrag?: (event: React.DragEvent) => void;
}

type ProjectMutation = ReturnType<typeof useProjectAction>;

export function ProjectDetails({ project, mutation, client, homepage, open, opened, blocked, notify }: {
  project?: Project; mutation: ProjectMutation; client: ClientKind; homepage?: string;
  open: (path: string, permanent?: boolean) => void; opened: string[]; blocked: boolean; notify: Notify;
}) {
  const { t } = useLocale();
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(),
    [project?.id, project?.path, project?.version, project?.packageState, project?.envFiles?.join(), blocked]);
  if (!project) return <p className="empty">{t('noDetails')}</p>;
  const host = homepage && new URL(homepage).hostname;
  const label = t('openSiteHint') + ' · ' + homepage;
  const link = <>{host}<ExternalLink size={13} aria-hidden /></>;
  async function show(path: string, permanent: boolean) {
    if (!project || blocked || project.state === 'missing') return;
    request.current?.abort();
    if (opened.includes(path)) return open(path, permanent);
    const controller = request.current = new AbortController();
    try {
      // Check access before replacing a preview. The editor reads its own live copy.
      await workspaceRequest(routes.files, project.id, { action: 'read', path, version: '' }, controller.signal);
      if (!controller.signal.aborted) open(path, permanent);
    } catch {
      if (!controller.signal.aborted) notify('fileFailed', path, project.id);
    }
  }
  function file(path: string) {
    const hint = t('openChangedFile', { path });
    return <button key={path} type="button" className="detail-file" aria-label={hint} title={hint}
      disabled={blocked || project?.state === 'missing'} onClick={event => void show(path, event.detail > 1)}>{path}</button>;
  }
  const manifest = project.packageState === 'packageFound' || project.packageState === 'badPackage';
  const details: [string, ReactNode][] = [
    [t(project.git?.linked ? 'linkedRoot' : 'gitRoot'), project.git?.root],
    [t('branch'), [project.branch, project.commit].filter(Boolean).join(' · ')],
    [t('service'), t(project.state)], [t('port'), project.port],
    [t('startScript'), project.script ? project.manager + ' run ' + project.script : project.automatic && project.port ? 'next dev' : null],
    [t('environmentFiles'), project.envFiles === undefined ? null : project.envFiles === null ? t('scanFailed') :
      !project.envFiles.length ? t('fileAbsent') : <div className="flex flex-wrap gap-x-2 gap-y-1">
        {project.envFiles.map(path => path === localEnvFile ? file(path) :
          <div key={path} className="min-w-0" title={t('protectedFile')}>{path} <LockKeyhole size={12} className="inline" aria-label={t('protectedFile')} /></div>)}
      </div>],
    ['package.json', project.packageState && t(project.packageState)],
    [t('memory'), project.memory !== undefined ? project.memory + ' MiB' : null],
  ];
  return (
    <div className="project-details">
      <h2>
        {project.name.toLowerCase() !== host && project.name !== homepage && project.name}
        {homepage && (client === 'web' ?
          <a className="detail-homepage" href={homepage} target="_blank" rel="noopener noreferrer"
            aria-label={label} title={label}>{link}</a> :
          <IconButton className="detail-homepage" label={label} disabled={mutation.isPending}
            onClick={() => mutation.mutate({ action: 'openHomepage', id: project.id, version: project.version, homepage })}>
            {link}
          </IconButton>)}
      </h2>
      <div><span>{t('directory')}</span>
        <IconButton label={t('openFolder')} aria-label={t('openFolder') + ' · ' + project.path} className="detail-directory"
          disabled={mutation.isPending || project.state === 'missing'}
          onClick={() => mutation.mutate({ action: 'reveal', id: project.id })}>
          <Folder size={13} aria-hidden />{project.path}
        </IconButton>
      </div>
      {details.map(([label, value]) => value ? <div key={label}>
        <span>{label === 'package.json' && manifest ? file(label) : label}</span>{value}
      </div> : null)}
    </div>
  );
}

function ProjectTitle({ project, sortable, disabled, send, copy, dir, select, selected, children }: Pick<RowProps,
  'project' | 'sortable' | 'disabled' | 'send' | 'select' | 'selected' | 'children'> & { copy: () => void; dir: string }) {
  const { t } = useLocale();
  return (
    <div className="project-title">
      <InlineTip label={[project.name, project.path, sortable && t('moveFocusHint')].filter(Boolean).join('\n')}>
        <button className="project-name truncate"
        onClick={() => select()} aria-pressed={selected}>{project.name}</button>
      </InlineTip>
      <IconButton label={t('openFolder')} disabled={disabled || project.state === 'missing'}
        onClick={() => send({ action: 'reveal', id: project.id })}>
        <Folder size={13} aria-hidden />
      </IconButton>
      <IconButton label={t('copyName')} onClick={copy}>
        <Copy size={13} />
      </IconButton>
      {children}
      {dir !== project.name && <InlineTip label={project.path}><span className="directory truncate">{dir}</span></InlineTip>}
    </div>
  );
}

function ProjectService({ project, focusView, edit, disabled, task, hasOutput, showOutput, send }: Pick<RowProps, 'project' | 'focusView' | 'edit' | 'disabled' | 'hasOutput' | 'showOutput' | 'send'> & {
  task?: PreviewTask;
}) {
  const { t } = useLocale();
  const { port, url, state, memory, pid } = project;
  const actual = (url && new URL(url).port) || port;
  const progress = task && !task.error ? t(task.state) : undefined;
  const pending = !!progress || state === 'starting' || state === 'stopping' || state === 'installing';
  const Icon = state === 'running' || state === 'external' ? CircleCheck :
    state === 'off' ? CircleDashed : state === 'stopped' ? CircleStop : pending ? Circle : CircleAlert;
  const canView = !disabled && hasOutput(project);
  const compact = !pending && !task?.error && ['stopped', 'running', 'off'].includes(state);
  const detail = [canView && t('showOutput'), t(state), task?.error ? t(task.error) : progress, url, memory !== undefined && memory + ' MiB', pid && 'PID ' + pid].filter(Boolean).join('\n');
  const label = [t('port') + ' ' + actual, actual !== port && t('projectSettings') + ' · ' + port,
    project.managed ? t('busy') : state === 'missing' ? t(state) : actual === port && t('projectSettings')].filter(Boolean).join(' · ');
  return <div className="service-line" data-state={state}>
    <InlineTip label={detail}>
      <button type="button" className="service-state" aria-label={detail} disabled={!canView} onClick={() => showOutput(project)}>
      {task?.error ? <CircleAlert size={13} className="error" aria-hidden /> : pending ? <Spinner size={13} /> : <Icon size={13} aria-hidden />}
      <span className={compact ? 'sr-only' : 'truncate'} role="status">{progress || t(state)}</span>
      </button>
    </InlineTip>
    {port && <InlineTip label={[url, label].filter(Boolean).join('\n')}><button type="button" className="project-port" aria-label={label}
      disabled={disabled || project.managed || state === 'missing'}
      onClick={event => {
        event.stopPropagation();
        edit({ kind: 'save', project, focusPort: true });
      }}>:{actual}</button></InlineTip>}
    {memory !== undefined && <InlineTip label={detail}><span className="service-memory truncate">{memory} MiB</span></InlineTip>}
    <span className="project-focus" data-pinned={!focusView && project.focused || undefined}>
      <IconButton label={t(project.focused ? 'removeFocus' : 'addFocus') + ' · ' + project.name}
        disabled={disabled} aria-pressed={!!project.focused}
        onClick={() => send({ action: 'focus', id: project.id, focused: !project.focused })}>
        {!focusView && <Focus size={14} aria-hidden />}
        {project.focused ? <Minus size={15} /> : <Plus size={15} />}
      </IconButton>
    </span>
  </div>;
}

function ProjectTracking({ project, notify, drafts, disabled }: Pick<RowProps, 'project' | 'notify' | 'drafts' | 'disabled'>) {
  const git = useGit(project, false);
  useEffect(() => {
    if (git.error) notify(git.error, project.name, project.id);
  }, [git.error, notify, project.name, project.id]);
  return <TrackingCounts git={git} drafts={drafts(project.id)} disabled={disabled} />;
}

function ProjectRow({ project: p, focusView, sortable, notify, gitWrites, drafts, deselect, connected, selected, select, disabled, send, edit, hasShell, terminal, openGraph, children, onDrag, openReview, review, openService, hasOutput, showOutput, stopService }: RowProps) {
  const { t } = useLocale();
  const menu = useContextMenu<null>('project');
  const request = useRef(0);
  const dir = p.path.split(/[\\/]/).at(-1) || p.path;
  async function copy() {
    const seq = ++request.current;
    try {
      await writeClipboard(dir);
      if (seq === request.current) notify('copyName', dir, p.id);
    } catch {
      if (seq === request.current) notify('copyFailed', dir, p.id);
    }
  }
  const unavailable = disabled || p.state === 'missing';
  const canGraph = !unavailable && !p.git?.scoped && !!(p.branch || p.commit);
  const tracking = connected && p.state !== 'missing' && p.branch && p.tracking;
  const BranchIcon = p.unpublished ? CloudUpload : GitBranch;
  const counts = connected && visibleChanges(p);
  const canStart = p.port && !p.readIssue && !p.changed && !p.needsInstall && !unavailable;
  const row = { id: p.id, version: p.version };
  const progress = connected && (gitWrites.get(p.id) ?? p.gitProgress);
  const service = stopService(p.id);
  const task = review.tasks.find(item => item.id === p.id);
  // Opening an already running site also goes through the preview queue.
  const opening = !!p.url && (task?.state === 'queued' || task?.state === 'starting');
  const openHint = !connected ? t('disconnected') : disabled || review.busy ? t('pendingWrite') :
    review.previewReason(p) ?? (p.url ? t('openSiteHint') : p.state === 'starting' ? t('openWhenReady') : t('startAndOpen'));
  const previousError = useRef(task?.error);
  useEffect(() => {
    if (task?.error && previousError.current !== task.error) notify(task.error, p.name, p.id);
    previousError.current = task?.error;
  }, [task?.error, notify, p.id, p.name]);
  return (
    <div className="project-row" {...menu.bind(null)} data-project={p.id} data-selected={selected} data-tree={!!p.parent}
      onClick={event => {
        const target = event.target as Element;
        if (!event.currentTarget.contains(target) || target.closest('button, input, .grip')) return;
        if (selected) deselect();
        else select();
      }}>
      {menu.popup(() => ({
        files: !unavailable && (() => select('files')),
        git: !unavailable && !!(p.branch || p.commit) && (() => select('git')),
        projectTerminal: !unavailable && (() => terminal(p)),
        commitGraph: canGraph && (() => openGraph(p)),
        copyName: copy,
        copyAbsolutePath: () => copyText(p.path, notify, p.id),
        openFolder: !unavailable && (() => send({ action: 'reveal', id: p.id })),
        projectSettings: !p.managed && !disabled && !(p.parent && p.state === 'missing') && (() => edit({ kind: 'save', project: p })),
      }))}
      <div className="project-summary">
        <div className="project-identity">
          {onDrag && <span className="grip" draggable={!disabled} title={t('moveProject')} onDragStart={onDrag}>
            <GripVertical size={16} />
          </span>}
          {!!p.parent && <GitBranch className="tree-branch muted" size={14} aria-hidden />}
          <div className="project-info">
            <ProjectTitle project={p} sortable={sortable} copy={copy} dir={dir} disabled={disabled} send={send} select={select} selected={selected}>
              {children}
            </ProjectTitle>
          </div>
        </div>
        <div className="project-meta">
          {(p.branch || p.commit) && <div className="project-tracking">
            <button className="branch-link custom-scrollbar" aria-busy={!!progress} onClick={() => select('git')} disabled={unavailable}>
              {progress ? <Spinner size={13} /> : <BranchIcon size={13} aria-hidden />}
              <InlineTip label={[p.branch || p.commit, p.unpublished ? t('graphUnpublished') : p.tracking?.upstream].filter(Boolean).join('\n')}>
                <span className="truncate">{p.branch || p.commit}</span>
              </InlineTip>
              <span className="accent git-caption">{t('git')}</span>
              {counts && <ChangeCounts counts={counts} compact />}
            </button>
            {tracking && !!(tracking.ahead || tracking.behind) &&
              <ProjectTracking project={p} notify={notify} drafts={drafts} disabled={unavailable} />}
          </div>}
        </div>
      </div>
      <ProjectService project={p} focusView={focusView} edit={edit} send={send} disabled={disabled} task={opening ? undefined : task} hasOutput={hasOutput} showOutput={showOutput} />
      <div className="project-notices">
        {p.readIssue && <span className="error">{t(p.readIssue)}</span>}
        {p.changed && p.state !== 'missing' && <span className="error">{t('changedScript')}</span>}
        {p.task && <button type="button" className="status-action" disabled={disabled || !hasOutput(p)} onClick={() => showOutput(p)}>{t(p.task)}</button>}
      </div>
      <div className="row-tools">
        <IconButton label={t('review') + ' · ' + p.name} disabled={disabled || review.busy}
          onClick={event => { event.stopPropagation(); openReview(p); }}><ClipboardCheck size={15} /></IconButton>
        <IconButton label={t('commitGraph') + ' · ' + p.name} disabled={!canGraph}
          onClick={() => openGraph(p)}><GitGraph size={15} /></IconButton>
        <IconButton className="icon-button project-terminal" label={t('projectTerminal')} disabled={unavailable}
          onClick={() => terminal(p, true)}><Terminal size={15} className={hasShell(p.id) ? 'accent' : undefined} /></IconButton>
        {p.managed ? <>
          {p.state === 'running' && <IconButton label={t('restart')} disabled={disabled || service.busy || !canStart || !service.session}
            onClick={() => service.session && send({ action: 'restart', ...row, session: service.session }, () => openService(p))}><RotateCw size={15} /></IconButton>}
          <InlineTip label={t('stop')}><button className="action error service-action" aria-label={t('stop')} disabled={disabled || service.busy || (!service.stop && p.state !== 'installing')}
            onClick={p.state === 'installing' ? () => send({ action: 'stop', id: p.id }) : async () => {
              const error = await service.stop?.();
              if (error) notify(error, p.name, p.id);
              else showOutput(p);
            }}>
            {service.busy ? <Spinner size={13} /> : <Square size={13} />}<span>{t('stop')}</span>
          </button></InlineTip>
        </> :
          <IconButton label={t('projectSettings')} disabled={disabled || (!!p.parent && p.state === 'missing')}
            onClick={() => edit({ kind: 'save', project: p })}><Settings size={16} /></IconButton>}
        {p.port && !p.managed && p.state !== 'external' &&
          <InlineTip label={t('start')}><button className="action primary service-action" aria-label={t('start')} disabled={!canStart || p.state === 'occupied'}
            onClick={() => send({ action: 'start', ...row }, () => openService(p))}><Play size={14} /><span>{t('start')}</span></button></InlineTip>}
        {p.port && <InlineTip label={openHint}><button className={p.url ? 'action primary site-action' : 'action site-action'} aria-label={openHint}
          aria-busy={opening} disabled={disabled || review.busy || !review.ready(p)}
          onClick={() => review.open(p)}>
          {opening ? <Spinner size={14} /> : <ExternalLink size={14} />}<span>{t('openSite')}</span>
        </button></InlineTip>}
      </div>
      {!p.managed && p.state !== 'external' && (p.needsInstall || p.canCopyEnv) &&
        <div className="setup">
          {p.needsInstall && <span>{t('needsInstall')}</span>}
          {p.installVersion && <button disabled={unavailable} onClick={() => edit({ kind: 'install', project: p })}>{t('install')}</button>}
          {p.canCopyEnv && <button disabled={unavailable} onClick={() => edit({ kind: 'syncEnv', project: p })}>{t('syncEnv')}</button>}
        </div>}
    </div>
  );
}

export function ProjectList({ focusOrder, listRef, onScroll, notify, drafts, mutation, projects, selected, select, connected, hasShell, terminal, openGraph, openReview, review, openService, hasOutput, showOutput, stopService,
  deselect, organize, added, groups: stored, expanded, setExpanded, filter, setFilter }: OutputActions & {
  focusOrder: number[]; listRef: React.RefObject<HTMLDivElement | null>; onScroll: (top: number) => void;
  deselect: () => void; groups?: ProjectGroup[]; organize?: (groups: ProjectGroup[]) => void; added?: (selection: { paths: string[]; group: string }) => void;
  expanded: number[]; setExpanded: (ids: number[]) => void; filter: string; setFilter: (value: string) => void;
  mutation: ProjectMutation; projects: Project[]; selected?: number; select: (id: number, tab?: 'files' | 'git') => void; connected: boolean;
}) {
  const { t } = useLocale();
  const [moving, setMoving] = useState<ProjectGroup[]>();
  const [dialog, setDialog] = useState<DialogState>();
  const [overview, setOverview] = useState(false);
  const [focus, setFocus] = useState(() => {
    try { return localStorage.getItem('twist.focusView') === '1'; } catch { return false; }
  });
  const byId = new Map(projects.map(project => [project.id, project]));
  const focused = focusOrder.flatMap(id => {
    const project = byId.get(id);
    return project ? [project] : [];
  });
  const positions = useRef([0, 0]);
  function switchView() {
    const view = listRef.current;
    positions.current[Number(focus)] = view?.scrollTop ?? 0;
    setFocus(!focus);
    try { localStorage.setItem('twist.focusView', focus ? '0' : '1'); } catch {}
    if (view) requestAnimationFrame(() => { view.scrollTop = positions.current[Number(!focus)] ?? 0; });
  }
  const [destination, setDestination] = useState<number>();
  useLayoutEffect(() => {
    if (!destination) return;
    listRef.current?.querySelector('[data-project="' + destination + '"]')?.scrollIntoView({ block: 'nearest' });
    setDestination(undefined);
  }, [destination, listRef]);
  function locate(id: number) {
    const project = projects.find(item => item.id === id);
    if (!project) return;
    if (project.parent && !expanded.includes(project.parent)) setExpanded([...expanded, project.parent]);
    select(id);
    setDestination(id);
  }
  const sections = stored ?? [{ name: '', collapsed: false, ids: projects.filter(p => !p.parent).map(p => p.id) }];
  const groups = sections.map(g => g.name).filter(Boolean);
  const activeFilter = groups.includes(filter) ? filter : '';
  const roots = projects.filter(p => !p.parent && (!activeFilter || p.group === activeFilter));
  const chosen = useRef<Selection | null>(null);
  const drop = useFileDrop(connected && !moving && !mutation.isPending && (!dialog || dialog.kind === 'add'),
    dialog?.kind === 'add', takeProjects, initial => {
      chosen.current = initial;
      edit({ kind: 'add', initial });
    }, () => { if (!dialog) edit({ kind: 'add' }); });
  const disabled = !connected || mutation.isPending || drop.busy;
  const error = drop.error ? t(drop.error) : mutation.error ? t(mutation.error.message) : '';
  function send(action: ProjectAction, success?: (result: Selection | null) => void) {
    if (disabled) return;
    drop.clearError();
    if (organize && action.action === 'organize') { organize(action.groups); success?.(null); return; }
    if (organize && action.action === 'save') {
      const name = action.group?.trim() ?? '';
      const current = sections.find(g => g.ids.includes(action.id));
      mutation.mutate({ ...action, group: null }, { onSuccess: result => {
        if (current && name !== current.name) {
          organize(regroup(withGroup(sections, name), [action.id], name));
        }
        success?.(result);
      } });
      return;
    }
    const request = organize && action.action === 'import' ? { ...action, group: undefined } : action;
    mutation.mutate(request, { onSuccess: result => {
      if (action.action === 'choose' && result?.folders.length) chosen.current = result;
      if (action.action === 'import' && chosen.current?.token === action.token) {
        added?.({ paths: action.indexes.map(i => chosen.current!.folders[i]!.path), group: action.group ?? '' });
        if (activeFilter && activeFilter !== action.group) setFilter('');
        chosen.current = null;
      }
      success?.(result);
    } });
  }
  function edit(next?: DialogState) {
    drop.clearError();
    mutation.reset();
    setDialog(next);
  }
  const focusDrag = useFocusDrag(focusOrder, focused, disabled || !focus, (before, ids) =>
    send({ action: 'orderFocus', before, ids }));
  const organizer = useProjectGroups(sections, disabled, error, (before, groups, done) =>
    send({ action: 'organize', before, groups }, () => {
      if (activeFilter && !groups.some(g => g.name === activeFilter)) setFilter('');
      done?.();
    }));
  const gitWrites = useGitWrites();
  useEffect(() => {
    const action = mutation.variables;
    if (!action || !mutation.error || !('id' in action) || dialog || organizer.modal) return;
    notify(mutation.error.message, projects.find(p => p.id === action.id)?.name ?? '', action.id);
  }, [mutation.error, notify]);
  const common = { focusView: focus, notify, drafts, deselect, gitWrites, send, connected, disabled, edit, hasShell, terminal, openGraph, openReview, review, openService, hasOutput, showOutput, stopService };
  return (
    <section className="project-list" {...drop.handlers} data-dragging={drop.over && !dialog || undefined}>
      {drop.over && !dialog && <span className="drop-hint">{t(typeof window !== 'undefined' && window.twistProjectDrop ? 'dropProject' : 'dropPickerOnly')}</span>}
      <div className="project-heading">
        <h1 className="flex items-center gap-1 text-base font-semibold">
          <button type="button" className="focus-view" aria-label={t('projects')} aria-pressed={!overview && !focus} onClick={() => { setOverview(false); if (focus) switchView(); }}>
            <FolderOpen size={18} aria-hidden /><span className="truncate">{t('projects')}</span>
            <span className="change-group-count">{roots.length}</span>
          </button>
          <button type="button" className="focus-view" aria-label={t('focusView')} aria-pressed={!overview && focus} onClick={() => { setOverview(false); if (!focus) switchView(); }}>
            <Focus size={16} aria-hidden /><span className="truncate">{t('focusView')}</span>
            <span className="change-group-count">{focused.length}</span>
          </button>
          <button type="button" className="focus-view" aria-label={t('gitOverview')} title={t('gitOverview')}
            aria-pressed={overview} onClick={() => setOverview(true)}>
            <GitBranch size={16} aria-hidden /><span className="truncate">{t('git')}</span>
          </button>
        </h1>
        {!overview && !focus && groups.length > 0 && <SelectMenu label={t('groupFilter')} value={activeFilter} onChange={setFilter}
          options={[{ label: t('allGroups'), value: '' }, ...groups.map(value => ({ label: value, value }))]} />}
        <IconButton label={t('standaloneTerminal')} disabled={disabled} onClick={() => terminal()}>
          <Terminal size={15} aria-hidden />
        </IconButton>
        <ActionMenu trigger={<button type="button" className="icon-button" disabled={disabled}
          aria-label={t('addProject') + ' / ' + t('createGroup')}><Plus size={17} aria-hidden /></button>}
          items={[
            { label: t('addProject'), icon: <FolderPlus size={15} />, run: () => edit({ kind: 'add' }) },
            { label: t('createGroup'), icon: <Folder size={15} />, run: organizer.create },
            ...(projects.some(p => !p.parent) ? [{ label: t('moveProjects'), icon: <FolderInput size={15} />,
              run: () => { edit(); setMoving(sections); } }] : []),
          ]} />
      </div>
      <div ref={listRef} className="project-scroll custom-scrollbar" onScroll={event => onScroll(event.currentTarget.scrollTop)}>
        {!dialog && !moving && !organizer.modal && error && !(mutation.variables && 'id' in mutation.variables) && <p className="error mb-3 text-sm" role="alert">{error}</p>}
        {organizer.modal}
        {moving && <MoveProjects groups={moving} projects={projects} disabled={disabled} error={error}
          close={() => { if (!mutation.isPending) { edit(); setMoving(undefined); } }}
          move={(ids, name) => send({ action: 'organize', before: moving, groups: regroup(withGroup(moving, name), ids, name) }, () => {
            if (activeFilter && activeFilter !== name) setFilter('');
            setMoving(undefined);
          })} />}
        {overview ? <GitOverview projects={projects} disabled={disabled} selected={selected}
          drafts={drafts} select={select} openGraph={openGraph} /> : focus ? focused.length ? <div className="project-rows focused-rows">
          {focused.map(p => <div className="project-block" key={p.id} {...focusDrag(p.id)}>
            <ProjectRow project={p} sortable={!disabled && focused.length > 1} selected={selected === p.id} select={tab => select(p.id, tab)} {...common} />
          </div>)}
        </div> : <div className="project-empty rounded-lg border">
          {connected ? <button type="button" className="muted text-sm" onClick={switchView}>{t('focusEmpty')}</button> : <Loading label={t('connecting')} />}
        </div> : !roots.length && !groups.length ? <div className="project-empty rounded-lg border">
          <img src="/twist-dev.svg" width="30" height="30" alt="" />
          {connected ? <p>{t('noProjects')}</p> : <Loading label={t('connecting')} />}
        </div> : organizer.list(activeFilter, organize, connected ? projects : [], selected, locate, (id, onDrag) => {
            const p = projects.find(p => p.id === id && !p.parent);
            if (!p) return null;
            const trees = projects.filter(child => child.parent === p.id);
            const open = expanded.includes(p.id);
            return (
              <>
                <ProjectRow project={p} selected={selected === p.id} select={tab => select(p.id, tab)} {...common} onDrag={onDrag}>
                  {trees.length > 0 && <button type="button" className="trees" aria-expanded={open}
                    aria-label={t('worktrees') + ' · ' + p.name + ' · ' + trees.length} title={t('worktrees') + ' · ' + trees.length}
                    onClick={() => setExpanded(open ? expanded.filter(id => id !== p.id) : [...expanded, p.id])}>
                    <GitBranch size={13} aria-hidden />{trees.length}<ChevronDown size={11} aria-hidden />
                  </button>}
                </ProjectRow>
                {open && trees.map(child => <ProjectRow key={child.id} project={child} selected={selected === child.id}
                  select={tab => select(child.id, tab)} {...common} />)}
              </>
            );
          })}
      </div>
      {dialog && <Suspense fallback={<Loading label={t('loading')} />}>
        <ProjectDialog dialog={dialog} projects={projects} groups={sections} filter={activeFilter} send={send} busy={disabled} error={error} dragging={drop.over}
          remove={project => edit({ kind: 'remove', project })}
          close={() => { if (!mutation.isPending && !drop.busy) edit(); }} />
      </Suspense>}
    </section>
  );
}
