import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { create } from 'zustand';
import {
  Activity, ClipboardCheck, Files, GitBranch, Info,
  LayoutGrid, Logs, PanelBottom, PanelLeft, PanelRight, Terminal,
} from 'lucide-react';
import { defaultLayout } from '@twist/core';
import { useProjectAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ClientKind, DiffPosition, EditorPosition, FileDraft, Layout, Panel, WorkspaceSnapshot, WorkspaceView } from '@twist/types';
import { ClientSwitch } from './client-switch';
import { UpdateButton } from './update-button';
import { IconButton, Loading, Modal, Pane, ResizeHandle, SelectMenu, ToggleMenu } from '@twist/ui';
import { fitLayout, panelKeys, shortcutPanel, shortcuts, visibility } from './layout';
import { usePanelPreview } from './panel-preview';
import { useConsole } from './console-panel';
import { ProjectDetails, ProjectList } from './project-list';
import { useReview } from './review-panel';
import { GitPanel, resolveDiff, useGit } from './git-panel';
import { HistoryTree } from './history-tree';
import { FileView, useFilePanel } from './file-panel';
import './source.css';

declare const TWIST_VERSION: string;
const DiffView = lazy(() => import('./diff-view').then(module => ({ default: module.DiffView })));
type Source = NonNullable<WorkspaceView['source']>;
const icons = { left: PanelLeft, right: PanelRight, bottom: PanelBottom };
const useView = create<{
  width: number;
  height: number;
}>(() => ({ width: window.innerWidth, height: window.innerHeight }));

interface WorkbenchProps {
  state?: WorkspaceSnapshot;
  layout: Layout;
  client: ClientKind;
  ticket?: string;
  settings: React.ReactNode;
  status: React.ReactNode;
  save: (change: Partial<Layout>) => void;
}

export function Workbench({ state, layout, client, ticket, settings, status, save }: WorkbenchProps) {
  const { t } = useLocale();
  const { width, height } = useView();
  const [preview, setPreview] = useState<Partial<Record<Panel, number>>>({});
  const mac = navigator.platform.startsWith('Mac');
  const native = client === 'desktop' && mac;
  const sizes = fitLayout({ ...layout, ...preview }, width, height, native);
  const disabled = !state;
  const peek = usePanelPreview(layout, disabled);
  const leftVisible = layout.leftOpen || peek.floating === 'left';
  const bottomVisible = layout.bottomOpen || peek.floating === 'bottom';
  const rightVisible = layout.rightOpen || peek.floating === 'right';
  const projects = state?.projects ?? [];
  const [selected, setSelected] = useState<number>();
  const current = projects.find(p => p.id === selected);
  const projectAction = useProjectAction();
  const output = useConsole(state, current, () => {
    if (!bottomVisible) save({ bottomOpen: true });
  }, peek.floating === 'bottom');
  const tasks = projects.filter(p => p.state === 'installing' || p.task);
  const [right, setRight] = useState('details');
  const review = useReview(state, () => {
    setRight('review');
    if (!rightVisible) save({ rightOpen: true });
  });

  const tab = layout.leftTab ?? 'files';
  const [source, setSource] = useState<Source>();
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<number[]>([]);
  const [visit, setVisit] = useState(0);
  const draft = useRef<FileDraft | undefined>(undefined);
  const editing = useRef(false);
  const editor = useRef<EditorPosition | undefined>(undefined);
  const position = useRef<DiffPosition>({});
  const [wrapped, setWrapped] = useState(false);
  const [pending, setPending] = useState<{ run: () => void }>();
  const [transferring, setTransferring] = useState(false);
  const [{ dirty, saving }, setDraft] = useState({ dirty: false, saving: false });
  const report = useCallback((dirty: boolean, saving: boolean) => setDraft({ dirty, saving }), []);
  const git = useGit(current?.branch || current?.commit ? current : undefined, (leftVisible && tab === 'git') || source?.kind === 'diff');
  const diff = source?.kind === 'diff' && git.status ? resolveDiff(git.status, source) : undefined;
  const historical = source?.kind === 'history' ? source : undefined;
  const owner = historical && projects.find(p => p.id === historical.project && p.state !== 'missing');
  useEffect(() => {
    if (source?.kind !== 'diff' || !state || !projects.length) return;
    if (!current || current.state === 'missing' || (!current.branch && !current.commit) || (git.status && !diff)) setSource(undefined);
    else if (diff && diff.side !== source.side) setSource({ ...source, side: diff.side });
  }, [current, state, source, git.status, diff?.side]);
  useEffect(() => {
    if (!dirty && !saving) return;
    function prompt(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener('beforeunload', prompt);
    return () => window.removeEventListener('beforeunload', prompt);
  }, [dirty, saving]);

  function capture(): WorkspaceView {
    return {
      selected, tab, right, expandedFolders: [...expandedFolders], filter, expanded, source, wrapped, review: review.choice,
      bottom: output.panel, terminal: output.selected, log: output.log,
      logPosition: output.logPosition.current, editing: editing.current,
      file: source?.kind === 'file' ? draft.current : undefined,
      editor: source?.kind === 'file' ? editor.current : undefined,
      diff: source?.kind === 'diff' || historical ? position.current : undefined,
      commit: git.status && git.message ? { draft: git.status.draft, message: git.message } : undefined,
    };
  }
  function resume(view: WorkspaceView) {
    function run() {
      report(false, false);
      setPending(undefined);
      setSelected(view.selected);
      setExpandedFolders(new Set(view.expandedFolders));
      setFilter(view.filter);
      setExpanded(view.expanded);
      setRight(view.right);
      setWrapped(view.wrapped);
      output.restore(view.bottom, view.terminal, view.log, view.logPosition);
      if (view.review.revision === state?.review.revision) review.restore(view.review);
      if (view.commit) git.restore(view.commit.draft, view.commit.message);
      editing.current = !!view.editing;
      draft.current = view.file;
      editor.current = view.editor;
      position.current = view.diff ?? {};
      setSource(view.source);
      setVisit(n => n + 1);
    }
    const sameDraft = view.selected === selected && source?.kind === 'file' && view.source?.kind === 'file' &&
      view.source.path === source.path && view.file && view.file.base.version === draft.current?.base.version &&
      view.file.text === draft.current.text;
    if (dirty && !sameDraft) setPending({ run });
    else run();
  }
  function navigate(next?: Source, id = selected, after?: () => void) {
    if (saving || (id === selected && next?.kind === 'file' && source?.kind === 'file' && source.path === next.path)) return;
    function run() {
      report(false, false);
      if (id !== selected) setExpandedFolders(new Set());
      editing.current = false;
      draft.current = undefined;
      editor.current = undefined;
      position.current = {};
      setSelected(id);
      setSource(next);
      setPending(undefined);
      after?.();
    }
    if (dirty) setPending({ run });
    else run();
  }
  function select(id: number, panel?: Layout['leftTab']) {
    if (saving || !state) return;
    function reveal() {
      const change: Partial<Layout> = {};
      if (panel && tab !== panel) change.leftTab = panel;
      if (!leftVisible) change.leftOpen = true;
      if (Object.keys(change).length) save(change);
    }
    if (id !== selected) navigate(undefined, id, reveal);
    else reveal();
  }
  const viewer = { close: () => navigate(), wrapped, toggle: () => setWrapped(v => !v) };
  const files = useFilePanel({
    id: leftVisible && tab === 'files' ? current?.id : undefined, expandedFolders, setExpandedFolders,
    selected: source?.kind === 'file' ? source.path : undefined,
    open: path => navigate({ kind: 'file', path }),
  });
  const picker = projects.length > 0 && <div className="source-picker">
    <SelectMenu label={t('projects')} options={projects.map(p => ({
      value: String(p.id), label: [p.name, p.branch || p.commit].filter(Boolean).join(' · '),
    }))} value={current ? String(current.id) : t('projects')} onChange={id => select(Number(id))} disabled={saving} />
  </div>;

  function toggle(panel: Panel) {
    peek.cancelOpening();
    const field = visibility(panel);
    save({ [field]: !layout[field] });
  }

  useEffect(() => {
    function resize() {
      useView.setState({ width: window.innerWidth, height: window.innerHeight });
    }
    window.addEventListener('resize', resize);
    resize();
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    // A window can switch layouts or another client can close the panel mid-drag.
    setPreview({});
  }, [disabled, layout.leftOpen, layout.rightOpen, layout.bottomOpen]);

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (disabled || document.querySelector('[role="dialog"], [role="menu"]')) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
    const panel = shortcutPanel(event);
    if (!panel) return;
    event.preventDefault();
    toggle(panel);
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => handleShortcut(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function handle(panel: Panel) {
    if (!layout[visibility(panel)]) return null;
    return <ResizeHandle label={t('resize', { panel: t(panel) })} target={panel} {...sizes[panel]}
      axis={panel === 'bottom' ? 'y' : 'x'} reverse={panel !== 'left'} disabled={disabled}
      onPreview={size => setPreview(size === null ? {} : { [panel]: size })}
      onCommit={size => save({ [panel]: size })} />;
  }

  const items = panelKeys.map(panel => ({
    label: t(panel),
    hint: mac ? '⌘' + shortcuts[panel].replace('Alt+', '⌥') : 'Ctrl+' + shortcuts[panel],
    checked: layout[visibility(panel)],
    toggle: () => toggle(panel),
  }));
  const empty = (message: string) => <p className="empty">{message}</p>;
  return (
    <div className="workbench" style={{
      '--panel-gap': sizes.gap + 'px', '--inner-gap': sizes.innerGap + 'px', '--top-gap': sizes.topGap + 'px',
    } as React.CSSProperties}>
      {output.modal}
      {review.dialog}
      <header className="topbar flex items-center gap-2" data-native={native || undefined}>
        <img src="/twist-dev.svg" width="24" height="24" alt="" className="shrink-0" />
        <strong className="whitespace-nowrap text-sm">Twist Dev</strong>
        <span className="muted ml-2 hidden border-l pl-4 text-xs sm:block">{t('workspace')}</span>
        <ClientSwitch client={client} ticket={ticket} connected={!disabled} saving={saving}
          capture={capture} resume={resume} onBusy={setTransferring} />
        <div role="group" aria-label={t('layout')} className="flex items-center gap-1">
          {panelKeys.map((panel, i) => {
            const Icon = icons[panel];
            const item = items[i]!;
            return (
              <IconButton key={panel} label={item.label} hint={item.hint} aria-pressed={item.checked}
                aria-controls={panel} {...peek.trigger(panel)} onClick={item.toggle} disabled={disabled}>
                <Icon size={17} aria-hidden />
              </IconButton>
            );
          })}
          <ToggleMenu items={items} disabled={disabled} action={{ label: t('resetLayout'), run: () => save(defaultLayout) }}
            trigger={<IconButton label={t('layout')}><LayoutGrid size={16} aria-hidden /></IconButton>} />
        </div>
        <div className="toolbar-settings flex border-l pl-2">{settings}</div>
      </header>
      <div className="work-area custom-scrollbar">
        <aside id="left" {...peek.panel('left')} style={{ width: sizes.left.value }} aria-label={t('left')}>
          <Pane iconsOnly label={t('left')} value={tab} tools={files.tools} onChange={value => {
            if (state && !saving && value !== tab && (value === 'files' || value === 'git')) save({ leftTab: value });
          }} tabs={[
            { id: 'files', label: t('files'), icon: Files, content: <>{picker}{files.content || empty(t('noFiles'))}</> },
            { id: 'git', label: t('git'), icon: GitBranch, content: <>{picker}
              {current && (current.branch || current.commit) ? <GitPanel key={current.id} git={git}
                editingPath={source?.kind === 'file' && (dirty || saving) ? source.path : undefined}
                openFile={path => navigate({ kind: 'file', path })}
                selected={source?.kind === 'diff' ? source : undefined} open={next => navigate(next)} /> :
                <div className="git-changes custom-scrollbar">{empty(t('noRepository'))}</div>}
              <HistoryTree projects={projects} current={git} visible={leftVisible && tab === 'git'}
                editing={dirty || saving} selected={historical} open={next => navigate(next)} /></> },
          ]} />
          {handle('left')}
        </aside>
        <div className="center" style={{ minWidth: sizes.centerMinWidth }}>
          <main className="custom-scrollbar">
            {source?.kind === 'file' && selected && <FileView key={JSON.stringify([visit, selected, source.path])}
              draft={draft} position={editor} editing={editing}
              id={selected} path={source.path} connected={!!current && current.state !== 'missing'} paused={!!pending} report={report} {...viewer} />}
            {diff && selected && <Suspense fallback={<Loading label={t('loading')} />}>
              <DiffView key={JSON.stringify([visit, selected, diff.file.path])} id={selected} position={position} {...diff} {...viewer} />
            </Suspense>}
            {historical && owner && <Suspense fallback={<Loading label={t('loading')} />}>
              <DiffView key={JSON.stringify([visit, owner.id, historical.file])} id={owner.id} position={position}
                history={historical} name={owner.name} {...viewer} />
            </Suspense>}
            {pending && <Modal title={t('discardDraft')} description={t('discardHint')} closeLabel={t('close')}
              onDismiss={() => setPending(undefined)}>
              <button disabled={saving || disabled} className="action" onClick={pending.run}>{t('discardDraft')}</button>
            </Modal>}
            <div className="overview" hidden={source?.kind === 'file' || !!diff || !!owner}>
              <ProjectList mutation={projectAction} projects={projects} selected={selected} select={select} connected={!disabled}
                expanded={expanded} setExpanded={setExpanded} filter={filter} setFilter={setFilter}
                review={review} reviewing={rightVisible && right === 'review'}
                terminal={output.openTerminal} logs={output.openLogs} />
            </div>
          </main>
          <section id="bottom" {...peek.panel('bottom')} aria-label={t('bottom')} style={{ height: sizes.bottom.value }}>
            {handle('bottom')}
            <Pane label={t('bottom')} value={output.panel} onChange={output.setPanel} tabs={[
              { id: 'terminal', label: t('terminal'), icon: Terminal, content: bottomVisible && output.terminal },
              { id: 'logs', label: t('logs'), icon: Logs, content: bottomVisible && output.logs },
              { id: 'tasks', label: t('tasks'), icon: Activity, content: tasks.length ?
                <ul className="empty">{tasks.map(p => <li key={p.id}>{p.name} · {t(p.task ?? p.state)}</li>)}</ul> :
                empty(t('noTasks')) },
            ]} />
          </section>
        </div>
        <aside id="right" {...peek.panel('right')} style={{ width: sizes.right.value }} aria-label={t('right')}>
          {handle('right')}
          <Pane label={t('right')} value={right} onChange={setRight} tabs={[
            { id: 'details', label: t('details'), icon: Info, content: <ProjectDetails project={current} mutation={projectAction} /> },
            { id: 'review', label: t('review'), icon: ClipboardCheck, content: review.panel },
          ]} />
        </aside>
      </div>
      <footer className="statusbar flex items-center gap-3 border-t px-3 text-xs">
        <span className="muted truncate tabular-nums">v{TWIST_VERSION}</span>
        {client === 'desktop' && <UpdateButton drafts={dirty || git.hasDrafts}
          busy={disabled || saving || !!pending} transferring={transferring} terminals={!!state?.terminals.length || !!state?.clients.web} />}
        {status}
      </footer>
    </div>
  );
}
