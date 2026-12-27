import { lazy, Suspense, useRef, useState } from 'react';
import {
  Check, ChevronDown, ClipboardCheck, Copy, ExternalLink, Folder, FolderOpen, GitBranch,
  GripVertical, Logs, Terminal, Play, Plus, RotateCw, Settings, Square,
} from 'lucide-react';
import type { useProjectAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Project, ProjectAction, Selection } from '@twist/types';
import { useRemoteWrites } from './git-panel';
import { IconButton, Loading, SelectMenu, Spinner } from '@twist/ui';
import type { DialogState } from './project-dialog';
import type { Review } from './review-panel';
import './projects.css';

const ProjectDialog = lazy(() => import('./project-dialog').then(module => ({ default: module.ProjectDialog })));

interface OutputActions {
  review: Review;
  reviewing: boolean;
  terminal: (project?: Project) => void;
  logs: (project: Project) => void;
}

interface RowProps extends OutputActions {
  remoteWrites: Set<number>;
  project: Project;
  connected: boolean;
  selected: boolean;
  select: (tab?: 'files' | 'git') => void;
  disabled: boolean;
  send: (action: ProjectAction) => void;
  edit: (dialog: DialogState) => void;
  children?: React.ReactNode;
  onDrag?: (event: React.DragEvent) => void;
}

type ProjectMutation = ReturnType<typeof useProjectAction>;

export function ProjectDetails({ project, mutation }: { project?: Project; mutation: ProjectMutation }) {
  const { t } = useLocale();
  if (!project) return <p className="empty">{t('noDetails')}</p>;
  const details = [
    [t('branch'), [project.branch, project.commit].filter(Boolean).join(' · ')],
    [t('service'), t(project.state)], [t('port'), project.port],
    [t('startScript'), project.script ? project.manager + ' run ' + project.script : project.automatic && project.port ? 'next dev' : null],
    [t('memory'), project.memory !== undefined ? project.memory + ' MiB' : null],
  ];
  return (
    <div className="project-details">
      <h2>{project.name}</h2>
      <div><span>{t('directory')}</span>
        <IconButton label={t('openFolder')} aria-label={t('openFolder') + ' · ' + project.path} className="detail-directory"
          disabled={mutation.isPending || project.state === 'missing'}
          onClick={() => mutation.mutate({ action: 'reveal', id: project.id })}>
          <Folder size={13} aria-hidden />{project.path}
        </IconButton>
      </div>
      {details.map(([label, value]) => value ? <div key={label}><span>{label}</span>{value}</div> : null)}
    </div>
  );
}

function ProjectTitle({ project, disabled, send, children }: Pick<RowProps, 'project' | 'disabled' | 'send' | 'children'>) {
  const { t } = useLocale();
  const [feedback, setFeedback] = useState<'ok' | 'error'>();
  const request = useRef(0);
  const dir = project.path.split('/').at(-1) || project.path;
  async function copy() {
    const seq = ++request.current;
    try {
      await navigator.clipboard.writeText(dir);
      if (seq === request.current) setFeedback('ok');
    } catch {
      if (seq === request.current) setFeedback('error');
    }
    window.setTimeout(() => { if (seq === request.current) setFeedback(undefined); }, 1500);
  }
  return (
    <>
      <div className="project-title">
        {children}
        <IconButton label={t('openFolder')} disabled={disabled || project.state === 'missing'}
          onClick={() => send({ action: 'reveal', id: project.id })}>
          <Folder size={13} aria-hidden />
        </IconButton>
        <IconButton label={t('copyName')} onClick={copy}>
          {feedback === 'ok' ? <Check size={13} /> : <Copy size={13} />}
        </IconButton>
      </div>
      {dir !== project.name && <div className="directory truncate" title={project.path}>{dir}</div>}
      {feedback === 'error' && <span role="alert" className="error">{t('copyFailed')}</span>}
    </>
  );
}

function ProjectRow({ project: p, remoteWrites, connected, selected, select, disabled, send, edit, terminal, logs, children, onDrag, review, reviewing }: RowProps) {
  const { t } = useLocale();
  const unavailable = disabled || p.state === 'missing';
  const tracking = connected && p.state !== 'missing' && p.branch && p.tracking;
  const counts = connected && p.state !== 'missing' ? p.changeCounts : undefined;
  const canStart = p.port && !p.changed && !p.needsInstall && !unavailable;
  const row = { id: p.id, version: p.version };
  const task = review.tasks.find(item => item.id === p.id);
  return (
    <div className="project-row" data-selected={selected} data-tree={!!p.parent}
      onClick={event => {
        const target = event.target as Element;
        if (!event.currentTarget.contains(target) || target.closest('button, input, .grip')) return;
        select();
      }}>
      {onDrag && <span className="grip" draggable={!disabled} title={t('moveProject')} onDragStart={onDrag}>
        <GripVertical size={16} />
      </span>}
      <div className="project-info">
        <ProjectTitle project={p} disabled={disabled} send={send}>
          {reviewing && review.roots.includes(p) && <input type="checkbox" aria-label={p.name}
            checked={review.selected.includes(p)} onChange={() => review.toggle(p.id)} />}
          <button className="project-name truncate" title={p.name} onClick={() => select()} aria-pressed={selected}>{p.name}</button>
        </ProjectTitle>
        <div className="flex flex-wrap gap-1">
          {p.group && <span className="group-tag">{p.group}</span>}
          {children}
        </div>
      </div>
      <div className="project-meta">
        {(p.branch || p.commit) && <div title={p.branch || p.commit}>
          <button className="branch-link" aria-busy={!!p.gitRemote || remoteWrites.has(p.id)} onClick={() => select('git')} disabled={unavailable}>
            {p.gitRemote || remoteWrites.has(p.id) ? <Spinner size={13} /> : <GitBranch size={13} aria-hidden />}<span className="truncate">{p.branch || p.commit}</span>
            {tracking && !!(tracking.ahead || tracking.behind) && <span className="shrink-0" title={tracking.upstream}>
              {t('incomingCommits', { count: tracking.behind })} {t('outgoingCommits', { count: tracking.ahead })}
            </span>}
            <span className="accent">{t('git')}</span>
            {counts && !!(counts.staged || counts.changes) && <span className="inline-flex shrink-0 gap-1">
              <span className="change-count" title={t('stagedChanges')} aria-label={t('stagedChanges') + ' ' + counts.staged}>{counts.staged}</span>
              <span className="change-count" title={t('changes')} aria-label={t('changes') + ' ' + counts.changes}>{counts.changes}</span>
            </span>}
          </button>
        </div>}
        <div className="service-line" data-state={p.state}>
          {t(p.state)}
          {p.port && <span title={p.url}>:{p.url ? new URL(p.url).port || p.port : p.port}</span>}
          {p.memory !== undefined && <span title={'PID ' + p.pid}>{p.memory} MiB</span>}
        </div>
        {p.changed && p.state !== 'missing' && <span className="error">{t('changedScript')}</span>}
        {p.task && <span role="status">{t(p.task)}</span>}
        {task && <span role="status" className={task.error ? 'error' : 'accent'}>{t(task.error ?? task.state)}</span>}
      </div>
      <div className="row-tools">
        <IconButton label={t('logs')} disabled={disabled} onClick={() => logs(p)}><Logs size={15} /></IconButton>
        <IconButton label={t('projectTerminal')} disabled={unavailable}
          onClick={() => terminal(p)}><Terminal size={15} /></IconButton>
        {p.managed ? <>
          {p.state === 'running' && <IconButton label={t('restart')} disabled={disabled || !canStart}
            onClick={() => send({ action: 'restart', ...row })}><RotateCw size={15} /></IconButton>}
          <button className="action service-action" disabled={disabled || p.state === 'stopping'}
            onClick={() => send({ action: 'stop', id: p.id })}><Square size={13} />{t('stop')}</button>
        </> :
          <IconButton label={t('projectSettings')} disabled={disabled || (!!p.parent && p.state === 'missing')}
            onClick={() => edit({ kind: 'save', project: p })}><Settings size={16} /></IconButton>}
        {p.port && !p.managed && p.state !== 'external' &&
          <button className="action primary service-action" disabled={!canStart || p.state === 'occupied'}
            onClick={() => send({ action: 'start', ...row })}><Play size={14} />{t('start')}</button>}
        {p.port && <button className={p.url ? 'action primary site-action' : 'action site-action'} title={t('openSiteHint')}
          disabled={disabled || review.busy || !review.ready(p)}
          onClick={() => review.open(p)}><ExternalLink size={14} />{t('openSite')}</button>}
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

export function ProjectList({ mutation, projects, selected, select, connected, terminal, logs, review, reviewing,
  expanded, setExpanded, filter, setFilter }: OutputActions & {
  expanded: number[]; setExpanded: (ids: number[]) => void; filter: string; setFilter: (value: string) => void;
  mutation: ProjectMutation; projects: Project[]; selected?: number; select: (id: number, tab?: 'files' | 'git') => void; connected: boolean;
}) {
  const { t } = useLocale();
  const [dialog, setDialog] = useState<DialogState>();
  const dragging = useRef<number | null>(null);
  const [drop, setDrop] = useState<{ id: number; after: boolean }>();
  const groups = [...new Set(projects.map(p => p.group).filter(Boolean))];
  const group = groups.includes(filter) ? filter : '';
  const roots = projects.filter(p => !p.parent && (!group || p.group === group));
  const disabled = !connected || mutation.isPending;
  const error = mutation.error ? t(mutation.error.message) : '';
  function send(action: ProjectAction, success?: (result: Selection | null) => void) {
    if (!disabled) mutation.mutate(action, { onSuccess: success });
  }
  function edit(next?: DialogState) {
    mutation.reset();
    setDialog(next);
  }
  function clearDrag() {
    setDrop(undefined);
    dragging.current = null;
  }
  function after(event: React.DragEvent) {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY > rect.top + rect.height / 2;
  }
  const remoteWrites = useRemoteWrites();
  const common = { remoteWrites, send, connected, disabled, edit, terminal, logs, review, reviewing };
  return (
    <section className="project-list">
      <div className="project-heading">
        <h1 className="flex items-center gap-2 text-base font-semibold">
          <FolderOpen className="accent" size={19} aria-hidden />{t('projects')}
          <span className="muted text-xs">{roots.length}</span>
        </h1>
        {groups.length > 0 && <SelectMenu label={t('group')} value={group} onChange={setFilter}
          options={[{ label: t('allGroups'), value: '' }, ...groups.map(value => ({ label: value, value }))]} />}
        <button className="action" disabled={disabled} aria-pressed={reviewing} onClick={review.show}>
          <ClipboardCheck size={15} />{t('review')}{!!review.selected.length && ' · ' + review.selected.length}
        </button>
        <IconButton label={t('standaloneTerminal')} disabled={disabled} onClick={() => terminal()}>
          <Terminal size={15} aria-hidden />
        </IconButton>
        <button className="action primary" disabled={disabled} onClick={() => edit({ kind: 'add' })}>
          <Plus size={15} />{t('addProject')}
        </button>
      </div>
      {!dialog && error && <p className="error mb-3 text-sm" role="alert">{error}</p>}
      {!roots.length ? <div className="project-empty rounded-lg border">
        <img src="/twist-dev.svg" width="30" height="30" alt="" />
        {connected ? <p>{t('noProjects')}</p> : <Loading label={t('connecting')} />}
      </div> : <div className="project-rows" onDragEnd={clearDrag}>
        {roots.map(p => {
          const trees = projects.filter(child => child.parent === p.id);
          const open = expanded.includes(p.id);
          return (
            <div key={p.id} className="project-block" data-drop={drop?.id === p.id ? drop.after ? 'after' : 'before' : undefined}
              onDragOver={e => {
                if (!dragging.current || disabled) return;
                e.preventDefault();
                setDrop(dragging.current === p.id ? undefined : { id: p.id, after: after(e) });
              }}
              onDrop={e => {
                if (!dragging.current) return;
                e.preventDefault();
                if (dragging.current !== p.id) send({ action: 'move', id: dragging.current, target: p.id, after: after(e) });
                clearDrag();
              }}>
              <ProjectRow project={p} selected={selected === p.id} select={tab => select(p.id, tab)} {...common}
                onDrag={e => {
                  dragging.current = p.id;
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('application/x-twist-project', String(p.id));
                }}>
                {trees.length > 0 && <button className="trees" aria-expanded={open}
                  onClick={() => setExpanded(open ? expanded.filter(id => id !== p.id) : [...expanded, p.id])}>
                  <ChevronDown size={12} />{t('worktrees')} {trees.length}
                </button>}
              </ProjectRow>
              {open && trees.map(child => <ProjectRow key={child.id} project={child} selected={selected === child.id}
                select={tab => select(child.id, tab)} {...common} />)}
            </div>
          );
        })}
      </div>}
      {dialog && <Suspense fallback={<Loading label={t('loading')} />}>
        <ProjectDialog dialog={dialog} projects={projects} send={send} busy={disabled} error={error}
          remove={project => edit({ kind: 'remove', project })}
          close={() => { if (!mutation.isPending) edit(); }} />
      </Suspense>}
    </section>
  );
}
