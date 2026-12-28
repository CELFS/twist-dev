import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import {
  Activity, ClipboardCheck, NotebookPen, Files, GitBranch, Info,
  LayoutGrid, Logs, PanelBottom, PanelLeft, PanelRight, Search, Terminal, X,
} from 'lucide-react';
import { defaultLayout, projectHomepage } from '@twist/core';
import { consoleAction, acknowledgeBranch, useProjectAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ClientKind, DiffPosition, FileMatch, HistorySelection, Layout, Panel, WorkspaceSnapshot, WorkspaceView } from '@twist/types';
import { ClientSwitch } from './client-switch';
import { BranchStatus } from './branch-status';
import { UpdateButton } from './update-button';
import { IconButton, Loading, Modal, Pane, ResizeHandle, SelectMenu, ToggleMenu } from '@twist/ui';
import { fitLayout, panelKeys, shortcutPanel, shortcuts, visibility } from './layout';
import { usePanelPreview } from './panel-preview';
import { useConsole } from './console-panel';
import { useProjectNotices } from './project-notices';
import { ProjectDetails, ProjectList } from './project-list';
import { ChangeCounts, visibleChanges } from './project-changes';
import { ReviewDraft } from './review-draft';
import { useReview } from './review-panel';
import { GitPanel, resolveDiff, useGit } from './git-panel';
import { HistoryTree } from './history-tree';
import { FileHistory } from './file-history';
import type { GraphFileState } from './graph-files';
import { FileView, useFilePanel } from './file-panel';
import { WorkspaceMenu, type Resolved } from './workspace-menu';
import { captureProfile, resolveProfile, type WorkspacePanels } from './workspace-profile';
import { defaultPanels, receiveWorkspace, rememberDefaultPanels, rememberWorkspace, savedWorkspaces } from './workspace-store';
import { FileTabs, closeTab, fileTab, localEnvFile, openTab, pinTab, snapshotTab, fileLists, type FileTab } from './file-tabs';
import { fileSession, lastWorkspace } from './file-session';
import { EditorStatus, type ReportMetrics } from './editor-status';
import type { Replacement } from './search-replace';
import { FileSearch } from './file-search';
import './source.css';

declare const TWIST_VERSION: string;
const Records = lazy(() => import('./records').then(module => ({ default: module.Records })));
const CommitGraph = lazy(() => import('./commit-graph').then(module => ({ default: module.CommitGraph })));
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

export function Workbench({ state: original, layout: shared, client, ticket, settings, status, save: saveShared }: WorkbenchProps) {
  const [space, setSpace] = useState<(Resolved & { name: string })>();
  const home = useRef<WorkspacePanels | undefined>(undefined);
  const registered = original?.projects ?? [];
  const [awaiting, setAwaiting] = useState<string[]>();
  useEffect(() => {
    if (!awaiting || !space || !original) return;
    const roots = registered.filter(p => awaiting.includes(p.path));
    if (roots.length !== awaiting.length) return;
    const next = registered.filter(p => !space.projects.some(slot => slot.id === p.id) &&
      roots.some(root => root.id === p.id || root.id === p.parent));
    setAwaiting(undefined);
    setSpace({ ...space, projects: [...space.projects, ...next], groups: space.groups.map(g =>
      g.name ? g : { ...g, ids: [...g.ids, ...next.filter(p => !p.parent).map(p => p.id)] }) });
  }, [awaiting, space, original]);
  const layout = space?.layout ?? shared;
  function save(change: Partial<Layout>) {
    if (!space) saveShared(change);
    else setSpace(old => old && ({ ...old, layout: { ...old.layout, ...change } }));
  }
  const state = original && space ? { ...original, groups: space.groups, projects: space.projects.flatMap(slot => {
    const p = registered.find(item => slot.path === item.path && slot.id === item.id && slot.parent === item.parent);
    return p ? [{ ...p, group: space.groups.find(g => g.ids.includes(p.parent ?? p.id))?.name ?? '' }] : [];
  }) } : original;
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
  const notices = useProjectNotices(projects, !disabled);
  const output = useConsole(state, current, () => {
    if (!bottomVisible) save({ bottomOpen: true });
  }, peek.floating === 'bottom');
  const locateWork = useEffectEvent((session?: string) => {
    if (!state) return;
    if (session) {
      if (!state.terminals.some(s => s.id === session && !s.exit)) return;
      output.activate(session);
    } else output.setPanel('tasks');
    if (!layout.bottomOpen) save({ bottomOpen: true });
  });
  useEffect(() => window.twistUpdate?.locate(id => locateWork(id)), []);
  const tasks = projects.flatMap(p => {
    const task = state?.previews.find(task => task.id === p.id && task.state !== 'failed');
    const activity = p.state === 'installing' ? p.state : task?.state;
    return activity || p.task ? [{ id: p.id, name: p.name, label: t(activity ?? p.task!), active: !!activity }] : [];
  });
  const running = tasks.filter(task => task.active);
  const [right, setRight] = useState('details');
  const review = useReview(state, () => {
    setRight('review');
    if (!layout.rightOpen) save({ rightOpen: true });
  }, selected, page => {
    if (page === 'projects') navigate();
    else if (page === 'review' || page === 'records') {
      setRight(page);
      if (!layout.rightOpen) save({ rightOpen: true });
    } else if (page === 'files' || page === 'search' || page === 'git') {
      save({ leftOpen: true, leftTab: page });
    } else if (page === 'terminal' || page === 'logs' || page === 'tasks') {
      output.setPanel(page);
      if (!layout.bottomOpen) save({ bottomOpen: true });
    }
  });

  const tab = layout.leftTab ?? 'files';
  const [source, setSource] = useState<Source>();
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<number[]>([]);
  const [visit, setVisit] = useState(0);
  const [quick, setQuick] = useState(false);
  const [jump, setJump] = useState<{ match?: string; lineNumber: number; column: number; endLine?: number; endColumn?: number }>();
  const [transferring, setTransferring] = useState(false);
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const [session, setSession] = useState<Pick<ReturnType<typeof fileSession>, 'save' | 'connect'>>();
  function workspaceByName(name: string) {
    const saved = name && savedWorkspaces().find(row => row.profile.name === name);
    if (saved) {
      try { return resolveProfile(saved, registered); }
      catch { notices.notify('workspaceInvalid', name); }
    }
  }
  function panels() {
    return { right, bottom: output.panel, expanded, filter };
  }
  function restorePanels(view?: WorkspacePanels) {
    setRight(view?.right ?? 'details');
    output.setPanel(view?.bottom ?? 'terminal');
    setExpanded(view?.expanded ?? []);
    setFilter(view?.filter ?? '');
    peek.dismiss();
    setPreview({});
    setQuick(false);
  }
  function restoreFiles(name: string, target?: Resolved, replace = false) {
    keepHistory(undefined);
    const initial = (target?.tabs ?? []).map(fileTab);
    const { selected, file, tabs: next, save, connect } = fileSession(name, target?.projects ?? registered,
      initial, target?.selected, target?.file, replace);
    setSession({ save, connect });
    setSelected(selected);
    setTabs(next);
    setSource(file && file !== localEnvFile ? { kind: 'file', path: file } : undefined);
  }
  useLayoutEffect(() => {
    if (!original || session || (!registered.length && original.groups.some(g => g.ids.length))) return;
    const name = lastWorkspace();
    const target = workspaceByName(name);
    home.current = defaultPanels(original.groups);
    if (target) {
      setSpace({ ...target, name });
      restorePanels(target.panels);
    } else if (home.current) restorePanels(home.current);
    restoreFiles(target ? name : '', target);
  }, [original, session]);
  const local = tabs.filter(item => item.project === selected);
  const lists = fileLists(local, setTabs);
  const path = source?.kind === 'file' ? source.path : undefined;
  const active = local.find(item => item.path === path && !item.closed);
  const membership = projects.map(p => p.id).join(',');
  useLayoutEffect(() => {
    if (!session || !original || transferring) return;
    const added = session.connect(projects);
    if (added.length) setTabs(all => [...all, ...added]);
    else session.save(tabs, selected, path);
  }, [session, membership, tabs, selected, path, transferring, disabled]);
  const metrics = useRef<ReportMetrics | null>(null);
  const position = useRef<DiffPosition>({});
  const [wrapped, setWrapped] = useState(false);
  const [pending, setPending] = useState<{ run: () => void; files?: string[]; file?: string }>();
  const [fileSaving, setSaving] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const saving = fileSaving || replacing;
  const [reviewDraft, reportReview] = useState(false);
  const [recordPending, reportRecord] = useState(false);
  const dirty = recordPending || reviewDraft || tabs.some(item => item.draft.current);
  const report = useCallback((_dirty: boolean, saving: boolean, editing: boolean) => {
    setSaving(saving);
    // Re-render the dirty indicators after the editor has updated its own draft ref.
    setTabs(all => all.map(item => item === active && editing && item.preview ? { ...item, preview: false } : item));
  }, [active]);
  const git = useGit(current?.branch || current?.commit ? current : undefined, (leftVisible && tab === 'git') || source?.kind === 'diff', true);
  const check = state?.branchCheck;
  const blocked = (id: number) => replacing || !!pending || transferring || git.draftFor(id) ||
    tabs.some(item => item.project === id && (item.draft.current || (saving && item === active)));
  const guarded = !!check && (check.restorePaths
    ? replacing || !!pending || transferring || tabs.some(item => item.project === check.id &&
      (item.draft.current || (saving && item === active)) && check.restorePaths!.includes(item.path))
    : blocked(check.id));
  useEffect(() => {
    if (check) acknowledgeBranch(check.token, !guarded);
  }, [check?.token, guarded]);
  const diff = source?.kind === 'diff' && git.status ? resolveDiff(git.status, source) : undefined;
  const [savedHistory, keepHistory] = useState<{ selection: HistorySelection; position: DiffPosition }>();
  const [graphFile, rememberFile] = useState<GraphFileState>();
  const sourceRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => sourceRequest.current?.abort(), [source, selected, visit, tab, leftVisible]);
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
    const snapshot = space && captureSpace(space.name, false);
    return {
      workspaceProfile: snapshot && { ids: snapshot.ids!, profile: JSON.stringify(snapshot.profile) },
      workspace: space?.name, selected, tab, right, expandedFolders: [...expandedFolders], filter, expanded,
      source: path === localEnvFile ? undefined : source, wrapped, review: review.choice,
      bottom: output.panel, terminal: output.selected, terminalSplit: output.splitIds, terminalLayout: output.layout, log: output.log,
      logPosition: output.logPosition.current, tabs: tabs.map(snapshotTab),
      diff: source?.kind === 'diff' || historical ? position.current : undefined,
      commit: git.status && git.message ? { draft: git.status.draft, message: git.message } : undefined,
    };
  }
  function resume(view: WorkspaceView) {
    const name = view.workspace ?? '';
    if (reviewDraft || ((space?.name ?? '') !== name && (dirty || git.hasDrafts))) {
      notices.notify('workspaceBlocked', name);
      return;
    }
    let target: Resolved | undefined;
    try { target = receiveWorkspace(view, registered); }
    catch (error) {
      notices.notify(error instanceof Error && error.message === 'workspaceChanged' ? 'workspaceChanged' : 'workspaceInvalid', name);
      return;
    }
    function run() {
      setPending(undefined);
      keepHistory(undefined);
      peek.dismiss();
      setQuick(false);
      setPreview({});
      setSelected(view.selected);
      setExpandedFolders(new Set(view.expandedFolders));
      setFilter(view.filter);
      setExpanded(view.expanded);
      setRight(view.right);
      setWrapped(view.wrapped);
      output.restore(view);
      if (view.review.revision === state?.review.revision) review.restore(view.review);
      if (view.commit) git.restore(view.commit.draft, view.commit.message, view.selected);
      setSpace(target && { ...target, name });
      const { save, connect } = fileSession(name, target?.projects ?? registered, restored, view.selected, undefined, true);
      setSession({ save, connect });
      setJump(undefined);
      setTabs(restored);
      position.current = view.diff ?? {};
      setSource(view.source?.kind === 'file' && view.source.path === localEnvFile ? undefined : view.source);
      setVisit(n => n + 1);
    }
    const restored = (view.tabs ?? []).map(fileTab);
    const { selected: id, source: next } = view;
    if (id && next?.kind === 'file' && !restored.some(item => item.project === id && item.path === next.path && !item.closed)) {
      restored.push(fileTab({ project: id, path: next.path, file: view.file, editing: view.editing, editor: view.editor }));
    }
    const losesDraft = tabs.some(item => item.draft.current && !restored.some(other =>
      item.project === other.project && item.path === other.path &&
      other.draft.current?.base.version === item.draft.current?.base.version && other.draft.current?.text === item.draft.current?.text));
    if (losesDraft) setPending({ run });
    else run();
  }
  function navigate(next?: Source, id = selected, after?: () => void, permanent = false, edit = false) {
    if (saving || pending) return;
    if (next?.kind === 'file' && historical && owner?.id === id) {
      keepHistory({ selection: historical, position: position.current });
    } else if (next?.kind !== 'file' || id !== selected) keepHistory(undefined);
    if (id && next?.kind === 'file') {
      setTabs(all => openTab(all, id, next.path, permanent, edit));
    }
    if (id !== selected) setExpandedFolders(new Set());
    setJump(undefined);
    position.current = {};
    setSelected(id);
    setSource(next);
    after?.();
  }
  function close(item: FileTab, unpinned = false) {
    if (saving || pending || !local.includes(item)) return;
    const targets = unpinned ? lists.strip.filter(t => !t.pinned) : [item];
    if (!targets.length) return;
    const drafts = targets.filter(t => t.draft.current).map(t => t.path);
    const removed = new Set(targets);
    function run() {
      setTabs(all => unpinned ? all.filter(t => !removed.has(t)) : closeTab(all, item));
      if (active && removed.has(active)) {
        setJump(undefined);
        const others = lists.strip.filter(tab => !removed.has(tab) && tab.path !== localEnvFile);
        const next = others.at(-1);
        if (!next && savedHistory && savedHistory.selection.project === selected) {
          position.current = savedHistory.position;
          setSource(savedHistory.selection);
          keepHistory(undefined);
        } else setSource(next ? { kind: 'file', path: next.path } : undefined);
      }
      setPending(undefined);
    }
    if (drafts.length) setPending({ run, files: unpinned ? drafts : undefined, file: unpinned ? undefined : item.path });
    else run();
  }
  function open(path: string, permanent = false) {
    navigate({ kind: 'file', path }, selected, undefined, permanent);
  }
  const graphKey = JSON.stringify([space?.name, current?.path]);
  const [graphs, remember] = useState<string[]>(() => {
    try {
      const values = JSON.parse(localStorage.getItem('twist.graphTabs') || '[]');
      if (Array.isArray(values)) return values.filter(value => typeof value === 'string');
    } catch {}
    return [];
  });
  const graphActive = source?.kind === 'graph';
  function rememberGraph(next: string[]) {
    remember(next);
    try { localStorage.setItem('twist.graphTabs', JSON.stringify(next)); } catch {}
  }
  function showGraph() {
    if (pending || saving || !current) return;
    if (!graphs.includes(graphKey)) rememberGraph([...graphs, graphKey]);
    navigate({ kind: 'graph' });
  }
  const graph = current && (current.branch || current.commit) && (graphActive || graphs.includes(graphKey)) ? {
    active: graphActive, show: showGraph, close: () => {
      if (pending || saving) return;
      rememberGraph(graphs.filter(key => key !== graphKey));
      if (graphActive) navigate();
    },
  } : undefined;
  const fileTabs = { graph, lists, path, open, saving: saving || !!pending || transferring, close, home: () => navigate(),
    closeUnpinned: (item: FileTab) => close(item, true),
    pin: (item: FileTab) => {
      if (!current || saving || pending || !local.includes(item)) return;
      const next = pinTab(tabs, item);
      setTabs(next);
    } };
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
  const search = {
    projects, tabs: space ? tabs.filter(item => projects.some(p => p.id === item.project)) : tabs, current: current?.id, disabled: fileSaving || !!pending || disabled || !!check || transferring,
    busy(active: boolean, changes?: Replacement[]) {
      setReplacing(active);
      if (!changes) return;
      for (const { tab, text } of changes) {
        const draft = tab.draft.current!;
        tab.draft.current = draft.base.text === text ? undefined : { ...draft, text };
      }
      setTabs(all => [...all]);
      setJump(undefined);
      setVisit(value => value + 1);
    },
    open(hit: FileMatch & { project: number }, permanent: boolean) {
      if (!projects.some(p => p.id === hit.project && p.state !== 'missing')) return;
      navigate({ kind: 'file', path: hit.path }, hit.project, () => {
        if (hit.line) setJump({ lineNumber: hit.line, column: hit.column ?? 1, endLine: hit.endLine, endColumn: hit.endColumn });
      }, permanent);
    },
  };
  const logPath = active?.path ?? diff?.file.old ?? diff?.file.path;
  const fileHistory = logPath && logPath !== localEnvFile && current?.commit && git.status &&
    <FileHistory key={git.status.history} id={current.id} path={logPath} version={git.status.history}
      disabled={git.busy || git.stale || !!pending || saving || transferring || !!check || replacing}
      open={selection => navigate(selection, current.id)} />;
  const viewer = { close: () => navigate(), wrapped, toggle: () => setWrapped(v => !v), fileHistory };
  const checkout = historical ? owner : diff ? current : undefined;
  const comparison = checkout && (historical || diff) ? {
    side: historical ? undefined : diff?.side,
    path: historical?.path ?? diff!.file.path,
    label: t(historical ? (historical.logPage === '' ? 'diffCompare' : 'diffHistory') :
      diff!.side === 'staged' ? 'diffIndex' : diff!.side === 'changes' ? 'diffWorktree' : 'diffConflict'),
    close: historical && (historical.logPage.startsWith('g') || graphFile?.selection === historical) ? showGraph : viewer.close,
  } : undefined;
  const retained = active && savedHistory?.selection.project === active.project ? {
    label: t(savedHistory.selection.logPage === '' ? 'diffCompare' : 'diffHistory'),
    path: savedHistory.selection.path, close: () => keepHistory(undefined),
    show: () => navigate(savedHistory.selection, active.project, () => { position.current = savedHistory.position; }),
  } : undefined;
  const sourceLink = {
    request: sourceRequest, fail: notices.notify,
    blocked: !!pending || saving || transferring || !!check,
    open(id: number, file: string, point?: { lineNumber: number; match: string }) {
      const project = projects.find(item => item.id === id);
      if (!project || project.state === 'missing' || project.gitBusy) return;
      navigate({ kind: 'file', path: file }, id, () => {
        if (active?.project === id && active.path === file && !active.editing.current) setVisit(n => n + 1);
        if (point && !tabs.some(item => item.project === id && item.path === file && item.draft.current))
          setJump({ ...point, column: 1 });
      }, true, true);
    },
  };
  const diffLink = { ...sourceLink, blocked: sourceLink.blocked || !checkout || checkout.state === 'missing' || !!checkout.gitBusy };
  const files = useFilePanel({
    branch: current?.branch, id: leftVisible && tab === 'files' ? current?.id : undefined, expandedFolders, setExpandedFolders,
    selected: active && source?.kind === 'file' ? source : undefined,
    open,
  });
  const picker = projects.length > 0 && <div className="source-picker">
    <SelectMenu label={t('projects')} options={projects.map(p => {
      const counts = tab === 'git' && visibleChanges(p);
      return {
        value: String(p.id), label: [p.name, p.branch || p.commit].filter(Boolean).join(' · '),
        trailing: counts && <ChangeCounts counts={counts} />,
      };
    })} value={current ? String(current.id) : t('projects')} onChange={id => select(Number(id))} disabled={saving} />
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

  useEffect(() => {
    if (!native || disabled) return;
    function quickOpen(event: KeyboardEvent) {
      if (event.code !== 'KeyP' || !event.metaKey || event.altKey || event.ctrlKey || event.shiftKey ||
        event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      if (!event.repeat && !document.querySelector('[role="dialog"], [role="menu"]')) setQuick(true);
    }
    window.addEventListener('keydown', quickOpen, true);
    return () => window.removeEventListener('keydown', quickOpen, true);
  }, [native, disabled]);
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
  function captureSpace(name: string, includeSessions = true) {
    if (!state || (space && projects.length !== space.projects.length)) throw new Error('workspaceInvalid');
    const saved = captureProfile(name, projects, state.groups, tabs, layout, includeSessions ? state.terminals : [], selected, path, panels());
    if (space) {
      const templates = space.shells.map(item => ({ ...item, project: projects.findIndex(p => p.id === item.project) }))
        .filter(item => item.project >= 0);
      for (const template of templates) {
        const same = (other: typeof template) => JSON.stringify(other) === JSON.stringify(template);
        if (saved.profile.shells.filter(same).length < templates.filter(same).length) saved.profile.shells.push(template);
      }
    }
    return saved;
  }
  useLayoutEffect(() => {
    if (!state || transferring || !session) return;
    if (!space) {
      home.current = panels();
      rememberDefaultPanels(home.current);
      return;
    }
    if (dirty || saving) return;
    try {
      const row = captureSpace(space.name, false);
      rememberWorkspace({ ...row, revision: space.revision });
    } catch { notices.notify('workspaceInvalid', space.name); }
  }, [space, session, disabled, transferring, right, output.panel, expanded, filter, dirty, saving, tabs, selected, path]);
  const workspaceBlocked = disabled || !!pending || dirty || saving || transferring || !!check || git.hasDrafts ||
    git.busy || projectAction.isPending || !!awaiting;
  function applySpace(name: string, resolved?: Resolved, saved = false) {
    if (workspaceBlocked) return;
    setAwaiting(undefined);
    setSpace(resolved && { ...resolved, name });
    restoreFiles(name, resolved, saved);
    restorePanels(resolved ? resolved.panels : home.current);
    setJump(undefined);
    setVisit(v => v + 1);
    setExpandedFolders(new Set());
  }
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
        <small className="build-version muted tabular-nums">{TWIST_VERSION}</small>
        <button type="button" className="quick-open" disabled={disabled} aria-expanded={quick}
          aria-controls={quick ? 'quick-files' : undefined} onClick={() => setQuick(!quick)}
          aria-label={t('quickFiles')} title={t('quickFiles') + (native ? ' · ⌘P' : '')}>
          <Search size={14} aria-hidden /><span className="truncate">{current?.name || t('quickFiles')}</span>
        </button>
        {quick && <FileSearch key={space?.name} {...search} dismiss={() => setQuick(false)} />}
        <div className="toolbar-actions ml-auto flex min-w-0 items-center">
          <ClientSwitch client={client} ticket={ticket} connected={!disabled && !!session}
            saving={saving || recordPending || !!check || projectAction.isPending || !!awaiting}
            privateDraft={tabs.find(item => item.path === localEnvFile && item.draft.current)?.path}
            capture={capture} resume={resume} onBusy={setTransferring} />
          <div role="group" aria-label={t('layout')} className="flex items-center">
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
          <div className="toolbar-settings flex border-l">
            <WorkspaceMenu registered={registered} capture={captureSpace} apply={applySpace}
              blocked={workspaceBlocked} revision={space?.revision}
              name={space?.name ?? ''} shells={space?.shells ?? []} start={async shell => {
                const project = projects.find(p => p.id === shell.project);
                if (!project || project.state === 'missing') throw new Error('unavailable');
                const result = await consoleAction({ action: 'template', ...shell, version: project.version });
                if (result.session) output.activate(result.session);
              }} />
            {settings}
          </div>
        </div>
      </header>
      <div className="work-area custom-scrollbar">
        <aside id="left" {...peek.panel('left')} style={{ width: sizes.left.value }} aria-label={t('left')}>
          <Pane iconsOnly label={t('left')} value={tab} tools={files.tools} onChange={value => {
            if (state && !saving && value !== tab && (value === 'files' || value === 'search' || value === 'git')) save({ leftTab: value });
          }} tabs={[
            { id: 'files', label: t('files'), icon: Files, content: <>{picker}{files.content || empty(t('noFiles'))}</> },
            { id: 'search', label: t('search'), icon: Search, content: <>{picker}
              {leftVisible && tab === 'search' && <FileSearch key={space?.name} {...search} />}</> },
            { id: 'git', label: t('git'), icon: GitBranch, content: <>{picker}
              {current && (current.branch || current.commit) ? <GitPanel key={current.id} git={git} graph={showGraph} drafts={blocked(current.id)}
                editingPaths={local.filter(item => item.draft.current || (saving && active === item)).map(item => item.path)}
                openFile={path => navigate({ kind: 'file', path })}
                selected={source?.kind === 'diff' ? source : undefined} open={next => navigate(next)} /> :
                <div className="git-changes custom-scrollbar">{empty(t('noRepository'))}</div>}
              <HistoryTree link={sourceLink} currentId={current?.id} projects={projects} current={git} visible={leftVisible && tab === 'git'}
                drafts={blocked}
                selected={historical} open={next => navigate(next)} /></> },
          ]} />
          {handle('left')}
        </aside>
        <div className="center" style={{ minWidth: sizes.centerMinWidth }}>
          <main className="custom-scrollbar">
            <FileTabs key={graphKey} {...fileTabs} comparison={comparison ?? retained} />
            {graphActive && graph && !git.status && !git.error && <Loading label={t('loading')} />}
            {graphActive && graph && git.error && !git.status && <p role="alert" className="error">
              {t(git.error)} <button type="button" className="action" onClick={git.refresh}>{t('refresh')}</button>
            </p>}
            {graphActive && graph && current && git.status && <Suspense fallback={<Loading label={t('loading')} />}>
              <CommitGraph key={graphKey} project={current} git={git} drafts={blocked(current.id)} paused={git.busy || git.stale} history={git.status?.history}
                link={sourceLink} saved={graphFile} open={next => {
                  rememberFile(next);
                  navigate(next.selection, current.id);
                }} />
            </Suspense>}
            {active && <FileView metrics={metrics} reveal={files.reveal} key={JSON.stringify([visit, active.project, active.path, current?.branch])}
              jump={jump} trackText={leftVisible && tab === 'search'} draft={active.draft} position={active.position} editing={active.editing}
              id={active.project} path={active.path} connected={!!current && current.state !== 'missing'}
              paused={!!pending || replacing || check?.id === active.project || git.progress?.action === 'switchBranch'} report={report} {...viewer} close={() => close(active)} />}
            {diff && selected && <Suspense fallback={<Loading label={t('loading')} />}>
              <DiffView key={JSON.stringify([visit, selected, current?.path, current?.branch, current?.commit, diff.file.id, diff.side])} link={diffLink} id={selected} position={position} {...diff} {...viewer} />
            </Suspense>}
            {historical && owner && <Suspense fallback={<Loading label={t('loading')} />}>
              <DiffView key={JSON.stringify([visit, owner.id, owner.path, owner.branch, owner.commit, historical.file])} link={diffLink} id={owner.id} position={position}
                history={historical} name={owner.name} {...viewer}
                close={comparison!.close} />
            </Suspense>}
            {pending && <Modal title={t(pending.files ? 'closeUnpinnedFiles' : 'discardDraft')} description={t('discardHint')} closeLabel={t('close')}
              onDismiss={() => setPending(undefined)}>
              {pending.file && <p className="mb-3 break-all text-sm">{pending.file}</p>}
              {pending.files && <ul className="custom-scrollbar mb-3 max-h-[35dvh] overflow-auto text-sm">
                {pending.files.map(file => <li key={file}>{file}</li>)}
              </ul>}
              <button disabled={saving || disabled} className="action" onClick={pending.run}>{t('discardDraft')}</button>
            </Modal>}
            <div className="overview" hidden={!!(graphActive && graph) || source?.kind === 'file' || !!diff || !!owner}>
              <ProjectList key={space?.name} notify={notices.notify} drafts={blocked} groups={state?.groups} organize={space ? groups => setSpace(old => old && ({ ...old, groups })) : undefined}
                added={space ? setAwaiting : undefined} deselect={() => {
                if (saving || pending) return;
                setSelected(undefined);
                setSource(undefined);
                setExpandedFolders(new Set());
              }} mutation={projectAction} projects={projects} selected={selected} select={select} connected={!disabled}
                expanded={expanded} setExpanded={setExpanded} filter={filter} setFilter={setFilter}
                openReview={project => navigate(undefined, project.id, review.show)}
                review={review} openService={output.openService} stopService={output.stopService}
                terminal={output.openTerminal} logs={output.openLogs} />
            </div>
          </main>
          <section id="bottom" {...peek.panel('bottom')} aria-label={t('bottom')} style={{ height: sizes.bottom.value }}>
            {handle('bottom')}
            <Pane label={t('bottom')} value={output.panel} onChange={output.setPanel}
              tools={<>{output.tools}<IconButton label={t('collapseConsole')} disabled={disabled} onClick={() => {
                if (peek.floating === 'bottom') peek.dismiss();
                else save({ bottomOpen: false });
              }}><X size={15} /></IconButton></>} tabs={[
              { id: 'terminal', label: t('terminal'), icon: Terminal, content: bottomVisible && output.terminal },
              { id: 'logs', label: t('logs'), icon: Logs, content: bottomVisible && output.logs },
              { id: 'tasks', label: t('tasks'), icon: Activity, content: tasks.length ?
                <ul className="empty">{tasks.map(p => <li key={p.id}>{p.name} · {p.label}</li>)}</ul> :
                empty(t('noTasks')) },
            ]} />
          </section>
        </div>
        <aside id="right" {...peek.panel('right')} style={{ width: sizes.right.value }} aria-label={t('right')}>
          {handle('right')}
          <Pane label={t('right')} value={right} onChange={setRight} order={layout.rightOrder && !layout.rightOrder.includes('records') ? [...layout.rightOrder, 'records'] : layout.rightOrder}
            reorder={disabled ? undefined : ids => save({ rightOrder: ids as Layout['rightOrder'] })} tabs={[
            { id: 'details', label: t('details'), icon: Info, content: <ProjectDetails project={current} mutation={projectAction}
              key={graphKey} open={open} opened={lists.strip.map(item => item.path)} notify={notices.notify}
              blocked={fileTabs.saving || !!check || git.progress?.action === 'switchBranch'}
              client={client} homepage={current && state && projectHomepage(current, projects, state.review)} /> },
            { id: 'review', label: t('review'), icon: ClipboardCheck, content: <ReviewDraft.Provider value={reportReview}>{review.panel}</ReviewDraft.Provider> },
            { id: 'records', label: t('records'), icon: NotebookPen, content: current && state ?
              <Suspense fallback={<Loading compact label={t('loading')} />}>
                <ReviewDraft.Provider value={reportReview}><Records key={JSON.stringify([current.id, current.path])} project={current} revision={state.noteRevision}
                  settings={state.review.revision} archive={state.archiveRevision} choice={review.choice} pending={reportRecord} /></ReviewDraft.Provider>
              </Suspense> : empty(t('recordProject')) },
            { id: 'files', label: t('files'), icon: Files, content: <FileTabs key={graphKey} {...fileTabs} sidebar /> },
          ]} />
        </aside>
      </div>
      {notices.banners}
      <footer className="statusbar flex items-center gap-2 text-xs">
        {git.project && <BranchStatus key={git.project.id} git={git} drafts={blocked(git.project.id)}
          openGit={() => select(git.project!.id, 'git')} graph={fileTabs.saving || check ? undefined : showGraph} />}
        {running.length > 0 && <button type="button" className="status-action shrink-0"
          aria-label={t('activeTasks', { count: running.length })}
          title={running.map(task => task.name + ' · ' + task.label).join('\n')}
          onClick={() => {
            output.setPanel('tasks');
            if (!layout.bottomOpen) save({ bottomOpen: true });
          }}><Activity size={14} aria-hidden />{running.length}</button>}
        {active && <EditorStatus key={JSON.stringify([visit, active.project, active.path])} report={metrics} />}
        {client === 'desktop' && <UpdateButton drafts={dirty || git.hasDrafts}
          offline={disabled} busy={saving || !!pending} transferring={transferring} />}
        {notices.bell}
        {status}
      </footer>
    </div>
  );
}
