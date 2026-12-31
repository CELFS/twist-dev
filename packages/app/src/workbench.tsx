import { GitErrorDialog } from './git-error-dialog';
import { GitOperationStatus } from './git-operation-status';
import { StatusClock } from './status-clock';
import { InlineTip } from './inline-tip';
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import {
  Activity, ArrowLeft, ArrowRight, ClipboardCheck, NotebookPen, Files, GitBranch, Info,
  LayoutGrid, PanelBottom, PanelLeft, PanelRight, Pin, Search, Terminal, X,
} from 'lucide-react';
import { defaultLayout, projectHomepage } from '@twist/core';
import { consoleAction, acknowledgeBranch, guardRestart, useProjectAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ClientKind, DiffPosition, FileMatch, HistorySelection, Layout, Panel, Project, ProjectView, WorkspaceSnapshot, WorkspaceView } from '@twist/types';
import { RecordDocument, useRecordTabs } from './record-tabs';
import { useRecordPending } from './record-draft';
import { SavedLayouts } from './saved-layouts';
import { ClientSwitch } from './client-switch';
import { BranchStatus } from './branch-status';
import { UpdateButton } from './update-button';
import { IconButton, Loading, Modal, Pane, ResizeHandle, SelectMenu, ToggleMenu, Tooltip } from '@twist/ui';
import { fitLayout, panelHint, panelKeys, quickOpenHint, shortcutPanel, visibility } from './layout';
import { useRetained } from './disclosure';
import { usePanelPreview } from './panel-preview';
import { useConsole } from './console-panel';
import { TerminalNavigation, type TerminalWorkspace } from './terminal-paths';
import { useProjectNotices } from './project-notices';
import { regroup, withGroup } from './group-order';
import { ProjectDetails, ProjectList } from './project-list';
import { readableChange } from './change-files';
import { ChangeCounts, visibleChanges } from './project-changes';
import { ReviewSource } from './worktree-source';
import { ReviewDraft } from './review-draft';
import { useReview } from './review-panel';
import { ConflictEditor, type ConflictTarget } from './git-conflict';
import { GitPanel, resolveDiff, useGit, useRestoreChanges } from './git-panel';
import { HistoryTree, type HistoryTreeMemory } from './history-tree';
import { FileHistory } from './file-history';
import type { GraphFileState } from './graph-files';
import { useTextMenu } from './text-menu';
import { CommandWorkspace } from './context-menu';
import { useFileActions } from './file-actions';
import { FileView, useFilePanel } from './file-panel';
import { WorkspaceMenu, type Resolved } from './workspace-menu';
import { captureProfile, resolveProfile, type WorkspacePanels } from './workspace-profile';
import { defaultPanels, receiveWorkspace, rememberDefaultPanels, rememberWorkspace, savedWorkspaces } from './workspace-store';
import { FileTabs, closeTab, fileTab, localEnvFile, openTab, pinTab, relocateTab, rememberTabs, snapshotTab, fileLists, type FileTab } from './file-tabs';
import { fileSession, lastWorkspace } from './file-session';
import { EditorModels } from './editor-models';
import { comparison as comparisonSource, navigation, removeLocations, trail, visitLocation, type Direction, type EditorJump, type OpenDefinition, type Source } from './navigation';
import { ScriptActions, useScriptPanel } from './script-panel';
import { EditorStatus, type ReportMetrics } from './editor-status';
import type { Replacement } from './search-replace';
import { ResultDocument, SearchTab, type ResultSheet } from './search-results';
import { FileSearch } from './file-search';
import './source.css';

declare const TWIST_VERSION: string;
declare global {
  interface Window { twistAbout?: () => void }
}
const Records = lazy(() => import('./records').then(module => ({ default: module.Records })));
const CommitGraph = lazy(() => import('./commit-graph').then(module => ({ default: module.CommitGraph })));
const DiffView = lazy(() => import('./diff-view').then(module => ({ default: module.DiffView })));
interface Scene extends Pick<ProjectView, 'search' | 'graphLayout'> {
  bottom?: string; listTop: number; treeTop: number; treePath?: string; graph?: ProjectView['graph']; graphTop?: number;
  graphFile?: GraphFileState; view?: ProjectView; last?: Source;
}
function scene(view?: ProjectView): Scene {
  return { listTop: view?.listTop ?? 0, treeTop: view?.treeTop ?? 0, treePath: view?.treePath,
    search: view?.search, graphLayout: view?.graphLayout,
    graph: view?.graph, graphTop: view?.graphTop, view, last: view?.last };
}
const icons = { left: PanelLeft, right: PanelRight, bottom: PanelBottom };
const useView = create<{
  width: number;
  height: number;
}>(() => ({ width: window.innerWidth, height: window.innerHeight }));

interface WorkbenchProps {
  saveCheckout: (checked: boolean) => void;
  state?: WorkspaceSnapshot;
  layout: Layout;
  client: ClientKind; reviewForeground: boolean;
  ticket?: string;
  settings: React.ReactNode;
  status: (showOutput: ReturnType<typeof useConsole>['showOutput']) => React.ReactNode;
  save: (change: Partial<Layout>) => void;
}

export function Workbench({ state: original, layout: shared, client, reviewForeground, ticket, settings, status, saveCheckout, save: saveShared }: WorkbenchProps) {
  const [space, setSpace] = useState<(Resolved & { name: string })>();
  const home = useRef<WorkspacePanels | undefined>(undefined);
  const registered = original?.projects ?? [];
  const [awaiting, setAwaiting] = useState<{ paths: string[]; group: string }>();
  useEffect(() => {
    if (!awaiting || !space || !original) return;
    const roots = registered.filter(p => awaiting.paths.includes(p.path));
    if (roots.length !== awaiting.paths.length) return;
    const next = registered.filter(p => !space.projects.some(slot => slot.id === p.id) &&
      roots.some(root => root.id === p.id || root.id === p.parent));
    setAwaiting(undefined);
    const groups = regroup(withGroup(space.groups, awaiting.group), next.filter(p => !p.parent).map(p => p.id), awaiting.group);
    setSpace({ ...space, projects: [...space.projects, ...next], groups });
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
  const [layoutsOpen, showLayouts] = useState(false);
  const [preview, setPreview] = useState<Partial<Record<Panel, number>>>({});
  const mac = navigator.platform.startsWith('Mac');
  const native = client === 'desktop' && mac;
  const [graphPreview, setGraphPreview] = useState<{ selection: HistorySelection; position: { current: DiffPosition } }>();
  // Only the rendered layout changes. Workspace and client snapshots retain the original sidebar.
  const visibleLayout = graphPreview && !layout.rightOpen ? { ...layout, rightOpen: true } : layout;
  const sizes = fitLayout({ ...visibleLayout, ...preview }, width, height, native);
  const disabled = !state;
  const peek = usePanelPreview(layout, disabled, !!graphPreview);
  const leftVisible = layout.leftOpen || peek.isFloating('left');
  const bottomVisible = layout.bottomOpen || peek.floating === 'bottom';
  const rightVisible = visibleLayout.rightOpen || peek.isFloating('right');
  const showLeft = useRetained(leftVisible);
  const peekLeft = useRetained(peek.isFloating('left'));
  const peekRight = useRetained(peek.isFloating('right'));
  const projects = state?.projects ?? [];
  const [nav, setNav] = useState(() => navigation());
  const { selected, source, position } = nav.current;
  const scenes = useRef(new Map<number, Scene>());
  const [handoff, switched] = useState(0);
  const [memory, setMemory] = useState(() => scene());
  const previewGraphFile = useCallback((next?: GraphFileState) => {
    if (next) memory.graphFile = next;
    setGraphPreview(next && { selection: next.selection, position: { current: {} } });
  }, [memory]);
  const overview = useRef<HTMLDivElement>(null);
  const keepOverview = useRef(false);
  useLayoutEffect(() => {
    if (!disabled && !source && overview.current) {
      if (keepOverview.current) memory.listTop = Math.max(0, overview.current.scrollTop);
      else overview.current.scrollTop = memory.listTop;
    }
    keepOverview.current = false;
  }, [memory, source, disabled]);
  const current = projects.find(p => p.id === selected);
  const rootProject = current?.git?.scoped ? projects.find(p => p.path === current.git?.root &&
    p.git?.root === p.path && p.state !== 'missing') : undefined;
  const projectAction = useProjectAction();
  const notices = useProjectNotices(projects, !disabled, registered);
  const textMenu = useTextMenu(notices.notify);
  const output = useConsole(state, current, () => {
    if (!bottomVisible) save({ bottomOpen: true });
  }, peek.floating === 'bottom', registered, notices.notify);
  const locateWork = useEffectEvent((session?: string) => {
    if (!state) return;
    if (session) {
      if (!state.terminals.some(s => s.id === session && !s.exit)) return;
      output.activate(session);
    } else output.setPanel('tasks');
    if (!layout.bottomOpen) save({ bottomOpen: true });
  });
  useEffect(() => window.twistUpdate?.locate(id => locateWork(id)), []);
  const shells = state?.terminals.filter(s => !s.service && !s.install && !s.exit) ?? [];
  const tasks = registered.flatMap(project => {
    const task = state?.previews.find(task => task.id === project.id);
    const install = project.state === 'installing';
    const activity = install ? project.state : task?.error ?? task?.state ?? project.task;
    if (!activity) return [];
    return [{ project, label: [t(install || !task ? 'install' : 'previewTask'), t(activity)].join(' · '),
      active: install || !!task && task.state !== 'failed' }];
  });
  const running = tasks.filter(task => task.active);
  const right = shared.rightTab ?? 'details';
  function setRight(id: string) {
    if (graphPreview) previewGraphFile();
    if (id !== right && (id === 'details' || id === 'files' || id === 'records' || id === 'review')) saveShared({ rightTab: id });
  }
  const [sheet, setSheet] = useState<ResultSheet>();
  const [readingResults, readResults] = useState(false);
  const records = useRecordTabs(projects, state?.noteRevision ?? 0, current, !!shared.allNotes, right === 'records',
    show => navigate(undefined, selected, show));
  const review = useReview(state, () => {
    setRight('review');
    if (!layout.rightOpen && !peek.pinned('right')) save({ rightOpen: true });
  }, selected, client !== 'desktop' ? 'preview' : reviewForeground ? 'previewForeground' : 'previewBackground', page => {
    if (page === 'projects') navigate();
    else if (page === 'review' || page === 'records') {
      setRight(page);
      if (!layout.rightOpen && !peek.pinned('right')) save({ rightOpen: true });
    } else if (page === 'files' || page === 'search' || page === 'git') {
      save(peek.pinned('left') ? { leftTab: page } : { leftOpen: true, leftTab: page });
    } else if (page === 'terminal' || page === 'logs' || page === 'tasks') {
      output.setPanel(page === 'logs' ? 'terminal' : page);
      if (!layout.bottomOpen) save({ bottomOpen: true });
    }
  });

  const tab = layout.leftTab ?? 'files';
  const [historyTree] = useState<HistoryTreeMemory>(() => ({ repositories: new Set() }));
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<number[]>([]);
  const [visit, setVisit] = useState(0);
  const [quick, setQuick] = useState(false);
  const [jump, setJump] = useState<EditorJump>();
  const [transferring, setTransferring] = useState(false);
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const [models] = useState(() => new EditorModels());
  useLayoutEffect(() => {
    models.retain(tabs.filter(item => !item.closed && item.path !== localEnvFile).map(item => item.position));
  }, [models, tabs]);
  useLayoutEffect(() => () => models.retain([]), [models]);
  const [closed, rememberClosed] = useState<ReturnType<typeof rememberTabs>>([]);
  const [session, setSession] = useState<Pick<ReturnType<typeof fileSession>, 'save' | 'connect' | 'folders' | 'remember'>>();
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
    records.back();
    readResults(false);
    output.setPanel(view?.bottom ?? 'terminal');
    setExpanded(view?.expanded ?? []);
    setFilter(view?.filter ?? '');
    peek.reset();
    setPreview({});
    setQuick(false);
  }
  function restoreFiles(name: string, target?: Resolved, replace = false) {
    scenes.current.clear();
    setSheet(undefined);
    const initial = (target?.tabs ?? []).map(fileTab);
    const available = target?.projects ?? registered;
    const { selected, file, tabs: next, save, connect, folders, remember, view, listTop, wrapped } = fileSession(name, available,
      initial, target?.selected, target?.file, replace);
    for (const project of available) {
      const saved = view(project.id);
      if (saved) scenes.current.set(project.id, { ...scene(), ...saved,
        treePath: saved.last?.kind === 'file' ? saved.last.path : undefined });
    }
    const current = scenes.current.get(selected ?? 0);
    const source: Source | undefined = file && file !== localEnvFile ? { kind: 'file', path: file } :
      current?.last?.kind === 'graph' ? current.last : undefined;
    setMemory({ ...(current ?? scene()), listTop, treePath: source?.kind === 'file' ? source.path : undefined });
    if (current?.bottom) output.setPanel(current.bottom);
    setWrapped(wrapped);
    setSession({ save, connect, folders, remember });
    rememberClosed([]);
    setExpandedFolders(folders.read(selected));
    setTabs(next);
    setNav(navigation({ selected, source }));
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
  useEffect(() => {
    if (!session || !original || transferring || (!registered.length && original.groups.some(g => g.ids.length))) return;
    const ids = new Set(projects.map(p => p.id));
    for (const id of scenes.current.keys()) if (id && !ids.has(id)) scenes.current.delete(id);
    setNav(old => removeLocations(old, (_, id) => !!id && !ids.has(id) && id !== old.current.selected));
  }, [membership, session, disabled, transferring]);
  useLayoutEffect(() => {
    if (!session || !original || transferring) return;
    const added = session.connect(projects);
    if (added.length) setTabs(all => [...all, ...added]);
    else session.save(tabs, selected, path);
  }, [session, membership, tabs, selected, path, transferring, disabled]);
  useLayoutEffect(() => {
    if (!disabled && !transferring) session?.folders.save(selected, expandedFolders);
  }, [session, selected, expandedFolders, transferring, disabled]);
  // Scroll and cursor refs change without rendering. Flush them before leaving this view.
  function rememberView() {
    if (!session || disabled || transferring) return;
    session.remember(selected, source, memory.treeTop, output.panel, memory.listTop, wrapped);
  }
  const flushView = useEffectEvent(() => {
    if (!session || disabled || transferring) return;
    rememberView();
    session.save(tabs, selected, path);
  });
  useLayoutEffect(() => {
    function flush() { flushView(); }
    function hide() { if (document.hidden) flush(); }
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);
  const metrics = useRef<ReportMetrics | null>(null);
  const [wrapped, setWrapped] = useState(false);
  useLayoutEffect(rememberView, [session, disabled, transferring, selected, source, memory, output.panel, wrapped]);
  const [pending, setPending] = useState<{ run: () => void; title?: string; files?: string[]; file?: string; ticket?: string }>();
  useLayoutEffect(() => {
    if (pending?.ticket && pending.ticket !== ticket) setPending(undefined);
  }, [pending, ticket]);
  const [fileSaving, setSaving] = useState(false);
  const [fileComposing, setFileComposing] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [managing, setManaging] = useState(false);
  const saving = fileSaving || replacing || managing;
  const [reviewDraft, reportReview] = useState(false);
  const recordPending = useRecordPending();
  const [conflict, setConflict] = useState<ConflictTarget>();
  const conflictDraft = conflict?.result !== undefined;
  const dirty = conflictDraft || recordPending || reviewDraft || tabs.some(item => item.draft.current);
  const report = useCallback((dirty: boolean, saving: boolean) => {
    setSaving(saving);
    // Re-render the dirty indicators after the editor has updated its own draft ref.
    setTabs(all => all.map(item => item === active && dirty && item.preview ? { ...item, preview: false } : item));
  }, [active]);
  const git = useGit(current?.branch || current?.commit ? current : undefined, (leftVisible && tab === 'git') || source?.kind === 'diff', true);
  const editingPaths = local.filter(item => item.draft.current || (saving && active === item)).map(item => item.path);
  const restore = useRestoreChanges(git, editingPaths);
  const check = state?.branchCheck;
  const restartDrafts = dirty || git.hasDrafts || fileComposing;
  useLayoutEffect(() => {
    if (client === 'web') return guardRestart(() => restartDrafts || saving || !!pending || transferring);
  }, [client, restartDrafts, saving, pending, transferring]);
  const blocked = (id: number) => (conflictDraft && conflict.project.id === id) || replacing || !!pending || transferring || git.draftFor(id) ||
    tabs.some(item => item.project === id && (item.draft.current || ((saving || fileComposing) && item === active)));
  const normalized = (path: string) => path.normalize().toLowerCase();
  // The same file can be open through the checkout and one or more registered subfolders.
  const checkedProject = check && registered.find(p => p.id === check.id);
  const checkedRoot = checkedProject?.path;
  const affected = (id: number) => !!check && (id === check.id ||
    !!checkedProject?.git && registered.some(p => p.id === id && p.git?.root === checkedProject.git?.root));
  const guarded = !!check && (check.restorePaths
    ? replacing || !!pending || transferring ||
      (conflictDraft && affected(conflict.project.id) && git.operation?.action?.action !== 'saveConflict' &&
        check.restorePaths.some(file => normalized(file) === normalized(conflict.file.path))) || tabs.some(item => {
      if (!affected(item.project) || !(item.draft.current || ((fileSaving || fileComposing) && item === active))) return false;
      const path = registered.find(p => p.id === item.project)?.path;
      return !path || !checkedRoot || check.restorePaths!.some(file => normalized(checkedRoot + '/' + file) === normalized(path + '/' + item.path));
    })
    : blocked(check.id) || registered.some(p => affected(p.id) && blocked(p.id)));
  useEffect(() => {
    if (check) acknowledgeBranch(check.token, !guarded);
  }, [check?.token, guarded]);
  const diff = source?.kind === 'diff' && git.status ? resolveDiff(git.status, source) : undefined;
  const retained = selected ? comparisonSource(nav.comparisons.get(selected)?.source) : undefined;
  const sourceRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => sourceRequest.current?.abort(), [source, selected, visit, tab, leftVisible]);
  const historical = source?.kind === 'history' ? source : undefined;
  const owner = historical && projects.find(p => p.id === historical.project && !p.git?.scoped && p.state !== 'missing');
  useEffect(() => {
    if (!state) return;
    if (source?.kind === 'graph' && (!current || current.git?.scoped || current.state === 'missing' || (!current.branch && !current.commit))) {
      setNav(old => removeLocations(old, (item, id) => id === selected && item?.kind === 'graph'));
    }
    if (historical && !owner) {
      setNav(old => removeLocations(old, item => item?.kind === 'history' && item.project === historical.project));
    }
    if (source?.kind !== 'diff') return;
    if (!current || current.state === 'missing' || (!current.branch && !current.commit) || (git.status && !diff)) {
      setNav(old => removeLocations(old, (item, id) => id === selected && item?.kind === 'diff' &&
        item.path === source.path && item.draft === source.draft));
    } else if (diff && diff.side !== source.side) {
      const entry = { ...nav.current, source: { ...source, side: diff.side } };
      setNav({ ...nav, current: entry, comparisons: new Map(nav.comparisons).set(current.id, entry) });
    }
  }, [current, state, source, git.status, diff?.side]);
  useEffect(() => {
    if (!restartDrafts && !saving) return;
    function prompt(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener('beforeunload', prompt);
    return () => window.removeEventListener('beforeunload', prompt);
  }, [restartDrafts, saving]);

  function projectView(): ProjectView {
    const files = memory.graphFile;
    return { ...panels(), project: selected ?? 0, expandedFolders: [...expandedFolders],
      last: source && 'path' in source && source.path === localEnvFile ? undefined : source,
      treePath: memory.treePath === localEnvFile ? undefined : memory.treePath,
      search: memory.search, graphLayout: memory.graphLayout,
      treeTop: memory.treeTop, listTop: memory.listTop, graph: memory.graph, graphTop: memory.graphTop,
      graphFiles: files && { target: files.selection.target, tree: files.tree, height: files.height, closed: [...files.closed] },
      graphOpen: !!graph, terminalLayout: output.layout, terminal: output.selected, terminalSplit: output.splitIds };
  }
  function capture(): WorkspaceView {
    const snapshot = space && captureSpace(space.name, false);
    return {
      terminalPositions: output.positions(),
      trail: trail(nav, localEnvFile),
      projectViews: [projectView(), ...[...scenes.current].flatMap(([id, { view }]) =>
        view && id !== (selected ?? 0) && (!id || projects.some(p => p.id === id)) ? [view] : [])],
      workspaceProfile: snapshot && { ids: snapshot.ids!, profile: JSON.stringify(snapshot.profile) },
      workspace: space?.name, selected, tab, right, expandedFolders: [...expandedFolders], filter, expanded,
      source: path === localEnvFile ? undefined : source, wrapped, review: review.capture(),
      bottom: output.panel, terminal: output.selected, terminalSplit: output.splitIds, terminalLayout: output.layout,
      tabs: tabs.map(snapshotTab),
      diff: source?.kind === 'diff' || historical ? position.current : undefined,
      commit: git.status && git.message ? { draft: git.status.draft, message: git.message } : undefined,
    };
  }
  function resume(view: WorkspaceView) {
    const name = view.workspace ?? '';
    if (reviewDraft || conflictDraft || ((space?.name ?? '') !== name && (dirty || git.hasDrafts))) {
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
      const available = target?.projects ?? registered;
      const views = view.projectViews?.filter(v => !v.project || available.some(p => p.id === v.project)) ?? [];
      scenes.current = new Map(views.map(v => [v.project, scene(v)]));
      const activeScene = scenes.current.get(view.selected ?? 0) ?? scene();
      if (view.source?.kind === 'file') activeScene.treePath = view.source.path;
      switched(n => n + 1);
      setSheet(undefined);
      setMemory(activeScene);
      const keys = new Map(available.map(p => [p.id, JSON.stringify([name || undefined, p.path])]));
      const changed = new Map(views.map(v => [keys.get(v.project), v.graphOpen]));
      if (view.source?.kind === 'graph' && view.selected) changed.set(keys.get(view.selected), true);
      rememberGraph([...graphs.filter(key => !changed.has(key)), ...[...changed].flatMap(([key, open]) => key && open ? [key] : [])]);
      peek.reset();
      setQuick(false);
      setPreview({});
      setExpandedFolders(new Set(view.expandedFolders));
      setFilter(view.filter);
      setExpanded(view.expanded);
      records.back();
      readResults(false);
      setWrapped(view.wrapped);
      output.restore(view);
      if (view.review.revision === state?.review.revision) review.restore(view.review);
      if (view.commit) git.restore(view.commit.draft, view.commit.message, view.selected);
      setSpace(target && { ...target, name });
      const { save, connect, folders, remember } = fileSession(name, target?.projects ?? registered, restored, view.selected, undefined, true);
      for (const item of views) {
        if (item.project !== view.selected) folders.save(item.project, new Set(item.expandedFolders));
      }
      setSession({ save, connect, folders, remember });
      rememberClosed([]);
      setJump(undefined);
      setTabs(restored);
      const next = navigation({ ...view, source: view.source?.kind === 'file' && view.source.path === localEnvFile ? undefined : view.source });
      for (const [id, saved] of scenes.current) {
        const entry = next.comparisons.get(id)?.source;
        const files = saved.view?.graphFiles;
        if (entry?.kind === 'history' && files?.target === entry.target)
          saved.graphFile = { selection: entry, height: files.height, tree: files.tree, closed: new Set(files.closed) };
      }
      setNav(next);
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
    if (losesDraft) setPending({ run, ticket });
    else run();
  }
  function navigate(next?: Source, project: number | null | undefined = selected, after?: () => void,
    permanent = false, edit = false, direction?: Direction, definition?: EditorJump) {
    if (saving || pending || transferring) return;
    records.back();
    readResults(false);
    const id = next?.kind === 'history' ? next.project : project ?? undefined;
    if (id && next?.kind === 'file') setTabs(all => openTab(all, id, next.path, permanent, edit));
    if (id !== selected) {
      rememberView();
      scenes.current.set(selected ?? 0, { ...memory, view: projectView(), last: source });
      const target = scenes.current.get(id ?? 0);
      // A selection in the visible list keeps its viewport, filter and expanded worktrees.
      keepOverview.current = !source && !next && !direction;
      setMemory({ ...(target ?? scene()), listTop: memory.listTop });
      setExpandedFolders(target?.view ? new Set(target.view.expandedFolders) : session?.folders.read(id) ?? new Set());
      output.switchProject(target?.view, target?.bottom);
    }
    const visited = visitLocation(nav, { selected: id, source: next }, direction, active?.position.current, !!definition);
    setJump(direction ? visited.current.editor : definition);
    setNav(visited);
    after?.();
  }
  const openDefinition: OpenDefinition = (path, point) => {
    navigate({ kind: 'file', path }, selected, undefined, true, false, undefined, point);
  };
  function travel(direction: Direction) {
    const entry = nav[direction].at(-1);
    if (entry) navigate(entry.source, entry.selected ?? null, undefined, false, false, direction);
  }
  function fallback(exclude: 'file' | 'graph' | 'comparison', remaining = lists.strip) {
    const file = remaining.findLast(item => item.path !== localEnvFile);
    const previous = nav.back.findLast(({ selected: id, source }) => {
      if (id !== selected || !source) return false;
      if (source.kind === 'file') return source.path !== localEnvFile && remaining.some(t => t.path === source.path);
      if (source.kind === 'graph') return exclude !== 'graph' && graph;
      return exclude !== 'comparison' && source === retained;
    });
    if (previous?.source) return previous.source;
    if (file) return { kind: 'file' as const, path: file.path };
    if (exclude !== 'comparison' && retained) return retained;
    if (exclude !== 'graph' && graph) return { kind: 'graph' as const };
  }
  function closeComparison() {
    if (saving || pending || transferring) return;
    const fromGraph = graph && historical && (/^[grc]/.test(historical.logPage) || memory.graphFile?.selection.target === historical.target);
    setNav(removeLocations(nav, (item, id) => id === selected && !!comparisonSource(item),
      fromGraph ? { kind: 'graph' } : fallback('comparison')));
  }
  function close(item: FileTab, group?: 'closeOtherFiles' | 'closeUnpinnedFiles') {
    if (saving || pending || transferring || !local.includes(item)) return;
    const targets = group ? lists.strip.filter(t => !t.pinned && (group !== 'closeOtherFiles' || t !== item)) : [item];
    if (!targets.length) return;
    const drafts = targets.filter(t => t.draft.current).map(t => t.path);
    const removed = new Set(targets);
    function run() {
      rememberClosed(old => rememberTabs(old, item.project, targets));
      setTabs(all => group ? all.filter(t => !removed.has(t)) : closeTab(all, item));
      if (active && removed.has(active)) setJump(undefined);
      const paths = new Set(targets.map(t => t.path));
      setNav(removeLocations(nav, (entry, id) => id === selected && entry?.kind === 'file' && paths.has(entry.path),
        group === 'closeOtherFiles' && !item.closed && item.path !== localEnvFile
          ? { kind: 'file', path: item.path } : fallback('file', lists.strip.filter(t => !removed.has(t)))));
      setPending(undefined);
    }
    if (drafts.length) setPending({ run, title: group, files: group ? drafts : undefined, file: group ? undefined : item.path });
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
  const [graphTarget, setGraphTarget] = useState<{ project: number; history: string; oid: string; graphRange?: boolean; visit: number }>();
  useLayoutEffect(() => {
    if (!graphActive || selected !== graphTarget?.project) setGraphTarget(undefined);
  }, [graphActive, selected]);
  function rememberGraph(next: string[]) {
    remember(next);
    try { localStorage.setItem('twist.graphTabs', JSON.stringify(next)); } catch {}
  }
  function openGraph(project: Project) {
    if (pending || saving || transferring || project.git?.scoped || !(project.branch || project.commit)) return;
    const key = JSON.stringify([space?.name, project.path]);
    if (!graphs.includes(key)) rememberGraph([...graphs, key]);
    navigate({ kind: 'graph' }, project.id);
  }
  function showGraph() {
    if (current) openGraph(current);
  }
  const graph = current && !current.git?.scoped && (current.branch || current.commit) && (graphActive || graphs.includes(graphKey)) ? {
    active: graphActive, show: showGraph, close: () => {
      if (pending || saving || transferring) return;
      rememberGraph(graphs.filter(key => key !== graphKey));
      setNav(removeLocations(nav, (entry, id) => id === selected && entry?.kind === 'graph', fallback('graph')));
    },
  } : undefined;
  const actions = useFileActions({
    project: current, notify: notices.notify, busy: setManaging, open,
    disabled: !current || current.state === 'missing' || !!current.gitBusy || saving || fileComposing || !!pending || transferring || !!check,
    done(request) {
      const path = request.action === 'create' ? request.path : request.to;
      if (current && request.action === 'move') {
        setTabs(all => relocateTab(all, current.id, request.path, path));
        rememberClosed(old => old.filter(t => t.project !== current.id || t.path !== request.path));
      }
      navigate({ kind: 'file', path }, selected, undefined, true, request.action === 'create');
      if (request.action === 'move') {
        setNav(old => removeLocations(old, (entry, id) => id === selected && entry?.kind === 'file' && entry.path === request.path));
      }
    },
  });
  const last = closed.find(entry => entry.project === selected && !lists.strip.some(t => t.path === entry.path));
  const fileTabs = { graph, lists, path, open, group: graphKey,
    saving: saving || !!pending || transferring, close, home: () => navigate(),
    locate: (item: FileTab) => {
      memory.treePath = undefined;
      if (active === item && leftVisible && tab === 'files') files.reveal(true);
      save(peek.pinned('left') ? { leftTab: 'files' } : { leftOpen: true, leftTab: 'files' });
      open(item.path, true);
    },
    reopen: last && (() => {
      rememberClosed(old => old.filter(entry => entry !== last));
      open(last.path, true);
    }),
    closeOthers: (item: FileTab) => close(item, 'closeOtherFiles'),
    closeUnpinned: (item: FileTab) => close(item, 'closeUnpinnedFiles'),
    pin: (item: FileTab) => {
      if (!current || saving || pending || !local.includes(item)) return;
      const next = pinTab(tabs, item);
      setTabs(next);
    } };
  function select(id: number, panel?: Layout['leftTab'], mode?: 'preview' | 'resume') {
    if (saving || !state) return;
    function reveal() {
      const change: Partial<Layout> = {};
      if (panel && tab !== panel) change.leftTab = panel;
      if (mode === 'preview') peek.previewProject();
      else if (mode !== 'resume' && !leftVisible) change.leftOpen = true;
      if (Object.keys(change).length) save(change);
    }
    if (id === selected) return reveal();
    const last = mode === 'resume' ? scenes.current.get(id)?.last : undefined;
    navigate(last?.kind === 'file' && last.path === localEnvFile ? undefined : last, id, reveal);
  }
  function showResults(result: ResultSheet) {
    navigate(undefined, selected, () => {
      setSheet(result);
      readResults(true);
    });
  }
  const search = {
    sheet: showResults,
    projects, tabs: space ? tabs.filter(item => projects.some(p => p.id === item.project)) : tabs, current: current?.id, disabled: fileSaving || managing || !!pending || disabled || !!check || transferring,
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
  const scripts = useScriptPanel(current, local, search.disabled || replacing || fileComposing, openDefinition);
  const rename = active && git.status?.files.find(item => item.path === active.path && item.old && !item.blocked);
  const change = active && git.status?.files.find(item => item.path === active.path);
  const history = git.status?.history;
  const openHistory = (selection: HistorySelection) => navigate(selection, selection.project);
  function locateCommit(id: number, version: string, oid: string, graphRange?: boolean) {
    const project = projects.find(item => item.id === id);
    if (!project || project.git?.scoped || saving || pending || transferring) return;
    if (graphPreview) previewGraphFile();
    // A different preview can lead back to the same commit while the graph stays mounted.
    setGraphTarget(last => ({ project: id, history: version, oid, graphRange, visit: (last?.visit ?? 0) + 1 }));
    openGraph(project);
  }
  const lineHistory = active && current?.commit && active.path !== localEnvFile && !change?.blocked && !current.git?.scoped &&
    history && git.status?.head === (current.branch || '(detached)') && git.status.hash === current.commit &&
    !git.busy && !git.stale && !saving && !transferring && !check && !fileComposing ? {
      version: history, old: rename?.old ?? '', change: change?.id,
      open: openHistory, graph: (oid: string) => locateCommit(current.id, history, oid),
    } : undefined;
  const logPath = rename?.old ?? active?.path ?? diff?.file.old ?? diff?.file.path;
  const fileHistory = logPath && logPath !== localEnvFile && current?.commit && !current.git?.scoped && git.status &&
    <FileHistory key={git.status.history} id={current.id} path={logPath} version={git.status.history}
      disabled={git.busy || git.stale || !!pending || saving || transferring || !!check || replacing}
      open={selection => navigate(selection, current.id)} />;
  const viewer = { close: closeComparison, wrapped, toggle: () => setWrapped(v => !v), fileHistory };
  const checkout = historical ? owner : diff || graphPreview ? current : undefined;
  const side = retained?.kind === 'diff' ? retained.side : undefined;
  const retainedFile = useMemo(() => retained?.kind === 'diff' && git.status ?
    resolveDiff(git.status, retained)?.file : undefined, [retained, git.status]);
  const comparison = retained ? {
    side, path: retained.path, project: retained.kind === 'history' ? retained.project : selected!,
    allowPath: retained.kind === 'history' || !!retainedFile && !retainedFile.blocked,
    reveal: !!retainedFile && readableChange(retainedFile),
    label: t(retained.kind === 'history' ? ((!retained.logPage || retained.logPage.startsWith('c')) ? 'diffCompare' : 'diffHistory') :
      side === 'staged' ? 'diffIndex' : side === 'changes' ? 'diffWorktree' : 'diffConflict'),
    close: closeComparison,
    show: comparisonSource(source) ? undefined : () => navigate(retained),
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
    actions,
    memory, branch: current?.branch, id: leftVisible && tab === 'files' ? current?.id : undefined, expandedFolders, setExpandedFolders,
    selected: active && source?.kind === 'file' ? source : undefined,
    open,
  });
  const openTerminalPath: TerminalWorkspace['open'] = ({ project, path, directory }, point) => {
    if (search.disabled || fileComposing || !projects.some(item => item.id === project.id &&
      item.path === project.path && item.state !== 'missing' && !item.gitBusy)) return;
    if (!directory) return navigate({ kind: 'file', path }, project.id, undefined, true, false, undefined, point);
    navigate(undefined, project.id, () => {
      save(peek.pinned('left') ? { leftTab: 'files' } : { leftOpen: true, leftTab: 'files' });
      files.revealDirectory(project.id, path);
    });
  };
  const picker = projects.length > 0 && <div className="source-picker">
    <SelectMenu label={t('projects')} options={projects.map(p => {
      const counts = tab === 'git' && visibleChanges(p);
      return {
        value: String(p.id), label: [p.name, p.branch || p.commit].filter(Boolean).join(' · '),
        trailing: counts && <ChangeCounts counts={counts} />,
      };
    })} value={current ? String(current.id) : t('projects')} onChange={id => select(Number(id), undefined, 'resume')} disabled={saving} />
  </div>;

  function toggle(panel: Panel) {
    peek.cancelOpening();
    if (panel === 'right' && graphPreview) {
      previewGraphFile();
      if (!layout.rightOpen) return;
    }
    const field = visibility(panel);
    save({ [field]: !layout[field] });
  }

  function sidebarTools(side: 'left' | 'right', tools?: React.ReactNode) {
    if (!peek.isFloating(side)) return tools;
    const pinned = peek.pinned(side);
    return <>{tools}<IconButton label={t(pinned ? 'unpinSidebar' : 'pinSidebar')} aria-controls={side}
      aria-pressed={pinned} onClick={() => peek.togglePin(side)}>
      <Pin size={14} fill={pinned ? 'currentColor' : 'none'} aria-hidden />
    </IconButton></>;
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
  }, [disabled, layout.leftOpen, visibleLayout.rightOpen, layout.bottomOpen]);

  useEffect(() => {
    if (!native || disabled) return;
    function quickOpen(event: KeyboardEvent) {
      if (event.code !== 'KeyP' || !event.metaKey || event.altKey || event.ctrlKey || event.shiftKey ||
        event.defaultPrevented) return;
      event.preventDefault();
      if (fileComposing || event.isComposing || event.keyCode === 229) return;
      if (!event.repeat && !document.querySelector('[role="dialog"], [role="menu"]')) setQuick(true);
    }
    window.addEventListener('keydown', quickOpen, true);
    return () => window.removeEventListener('keydown', quickOpen, true);
  }, [native, disabled, fileComposing]);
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
    if (!visibleLayout[visibility(panel)]) return null;
    return <ResizeHandle label={t('resize', { panel: t(panel) })} target={panel} {...sizes[panel]}
      axis={panel === 'bottom' ? 'y' : 'x'} reverse={panel !== 'left'} disabled={disabled}
      onPreview={size => setPreview(size === null ? {} : { [panel]: size })}
      onCommit={size => save({ [panel]: size })} />;
  }

  const items = panelKeys.map(panel => ({
    label: t(panel),
    hint: panelHint(panel, mac),
    checked: visibleLayout[visibility(panel)],
    toggle: () => toggle(panel),
  }));
  const [leftButton, ...rightButtons] = panelKeys.map((panel, i) => {
    const Icon = icons[panel];
    const item = items[i]!;
    return (
      <IconButton key={panel} label={item.label} hint={item.hint} aria-pressed={item.checked}
        aria-controls={panel} {...peek.trigger(panel)} onClick={event => {
          if (item.checked && event.detail) peek.blockHover(panel, event.currentTarget);
          item.toggle();
        }} disabled={disabled}>
        <Icon size={17} aria-hidden />
      </IconButton>
    );
  });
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
    rememberView();
    session?.save(tabs, selected, path);
    setAwaiting(undefined);
    restorePanels(resolved ? resolved.panels : home.current);
    setSpace(resolved && { ...resolved, name });
    restoreFiles(name, resolved, saved);
    setJump(undefined);
    setVisit(v => v + 1);
  }
  const product = 'Twist Dev ' + TWIST_VERSION;
  const showAbout = window.twistAbout;
  const empty = (message: string) => <p className="empty">{message}</p>;
  return (
    <ScriptActions value={scripts.actions}>
    <CommandWorkspace value={{ projects, notify: notices.notify, openHistory, locateCommit }}>
    <div className="workbench" {...textMenu} {...peek.edges(sizes.gap)} style={{
      '--panel-gap': sizes.gap + 'px', '--inner-gap': sizes.innerGap + 'px', '--top-gap': sizes.topGap + 'px',
    } as React.CSSProperties}>
      {actions.popup}
      {actions.dialog}
      {output.modal}
      {review.dialog}
      <header className="topbar flex items-center gap-2" data-native={native || undefined}>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            {showAbout ? <button type="button" aria-label={t('aboutTwistDev')} onClick={() => showAbout()}
              className="shrink-0 rounded-md hover:brightness-110 active:brightness-90">
              <img src="/twist-dev.svg" width="24" height="24" alt="" draggable={false} />
            </button> : <img src="/twist-dev.svg" width="24" height="24" alt={product} className="shrink-0" tabIndex={0} />}
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content side="bottom" sideOffset={6} collisionPadding={8} className="tip">{product}</Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
        <div className="toolbar-actions flex shrink-0">
          {leftButton}
          <IconButton label={t('navigateBack')} disabled={!nav.back.length || fileTabs.saving} onClick={() => travel('back')}><ArrowLeft size={14} /></IconButton>
          <IconButton label={t('navigateForward')} disabled={!nav.forward.length || fileTabs.saving} onClick={() => travel('forward')}><ArrowRight size={14} /></IconButton>
        </div>
        <button type="button" className="quick-open" disabled={disabled} aria-expanded={quick}
          aria-controls={quick ? 'quick-files' : undefined} onClick={() => setQuick(!quick)}
          aria-label={t('quickFiles')} title={t('quickFiles') + (native ? ' · ' + quickOpenHint : '')}>
          <Search size={14} aria-hidden /><span className="truncate">{current?.name || t('quickFiles')}</span>
        </button>
        {quick && <FileSearch key={space?.name} {...search} dismiss={() => setQuick(false)} />}
        <div className="toolbar-actions ml-auto flex min-w-0 items-center">
          <ClientSwitch client={client} ticket={ticket} connected={!disabled && !!session}
            saving={saving || fileComposing || recordPending || !!check || projectAction.isPending || !!awaiting}
            privateDraft={tabs.find(item => item.path === localEnvFile && item.draft.current)?.path}
            capture={capture} resume={resume} onBusy={setTransferring} />
          <div role="group" aria-label={t('layout')} className="flex items-center">
            {rightButtons}
            {layoutsOpen && <SavedLayouts layout={layout} disabled={disabled} close={() => showLayouts(false)}
              apply={next => { peek.reset(); setPreview({}); save(next); }} />}
            <ToggleMenu extraAction={{ label: t('savedLayouts'), run: () => showLayouts(true) }} items={items} disabled={disabled} action={{ label: t('resetLayout'), run: () => save(defaultLayout) }}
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
        <aside id="left" {...peek.panel('left')} inert={!leftVisible} data-preview={!layout.leftOpen && peekLeft || undefined}
          style={{ '--side-size': sizes.left.value + 'px' } as React.CSSProperties} aria-label={t('left')}>
          <Pane iconsOnly label={t('left')} value={tab} tools={sidebarTools('left', files.tools)} onChange={value => {
            if (state && !saving && value !== tab && (value === 'files' || value === 'search' || value === 'git')) save({ leftTab: value });
          }} tabs={[
            { id: 'files', label: t('files'), icon: Files, content: <>{picker}{files.content || empty(t('noFiles'))}</> },
            { id: 'search', label: t('search'), icon: Search, content: <>{picker}
              {showLeft && tab === 'search' && <FileSearch key={graphKey + handoff} memory={memory} {...search} />}</> },
            { id: 'git', label: t('git'), icon: GitBranch, content: <>{picker}
              {current && (current.branch || current.commit) ? <GitPanel key={current.id} git={git} graph={showGraph} drafts={blocked(current.id)}
                resolve={file => {
                  if (git.status) setConflict({ project: current, file, status: git.status });
                }}
                openRoot={rootProject ? () => select(rootProject.id, 'git') : undefined}
                editingPaths={editingPaths} confirmRestore={restore.confirmRestore}
                openFile={path => navigate({ kind: 'file', path })}
                selected={source?.kind === 'diff' && diff ? { ...source, side: diff.side } : undefined} open={next => navigate(next)} /> :
                <div className="git-changes custom-scrollbar">{empty(t(current?.readIssue === 'projectAccessDenied' ? current.readIssue : 'noRepository'))}</div>}
              <HistoryTree memory={historyTree} link={sourceLink} currentId={current?.id} projects={projects} current={git} visible={leftVisible && tab === 'git'}
                drafts={blocked}
                selected={historical} open={next => navigate(next)} /></> },
          ]} />
          {handle('left')}
        </aside>
        <div className="center" style={{ minWidth: sizes.centerMinWidth }}>
          <main className="custom-scrollbar">
            <FileTabs {...fileTabs} comparison={comparison} noteActive={!!records.entry || readingResults}
              records={sheet ? [<SearchTab key="results" sheet={sheet} active={readingResults} disabled={saving}
                show={() => showResults(sheet)} close={() => { setSheet(undefined); readResults(false); }} />, ...records.strip] : records.strip} />
            {readingResults && sheet && <ResultDocument sheet={sheet} projects={projects} disabled={search.disabled} open={search.open} />}
            {records.entry && records.owner && <RecordDocument key={records.entry.id} row={records.entry} owner={records.owner}
              center close={records.close} back={records.back} bottom={() => save({ bottomOpen: !layout.bottomOpen })} />}
            {(source?.kind === 'diff' || graphActive) && !git.status && !git.stale && <Loading label={t('loading')} />}
            {(source?.kind === 'diff' || graphActive) && !git.status && git.stale && <p>
              <button type="button" className="action" onClick={() => git.refresh()}>{t('refresh')}</button>
            </p>}
            {graphActive && graph && current && git.status && <Suspense fallback={<Loading label={t('loading')} />}>
              <CommitGraph key={graphKey + handoff + ':' + (graphTarget?.visit ?? 0)} project={current} target={graphTarget?.project === current.id ? graphTarget : undefined}
                actions={{ git, projects, checkoutNewBranch: !!state?.preferences.checkoutNewBranch, saveCheckout,
                  drafts: blocked(current.id), openGit: () => select(current.id, 'git'),
                  jump: search.disabled || replacing ? undefined : id => select(id, undefined, 'resume') }}
                paused={git.busy || git.stale} history={git.status?.history}
                link={sourceLink} memory={memory} saved={memory.graphFile} open={previewGraphFile} />
            </Suspense>}
            {active && <FileView open={open} tabs={tabs} openDefinition={openDefinition} models={models} metrics={metrics} reveal={files.reveal} lineHistory={lineHistory} key={JSON.stringify([visit, active.project, active.path, current?.branch])}
              autoSave={!!state?.preferences.autoSave} composing={fileComposing} setComposing={setFileComposing}
              jump={jump} trackText={scripts.tracking || leftVisible && tab === 'search'} draft={active.draft} position={active.position} editing={active.editing}
              id={active.project} path={active.path} connected={!!current && current.state !== 'missing'}
              paused={!!pending || managing || replacing || affected(active.project) || git.progress?.action === 'switchBranch' || git.progress?.action === 'renameBranch' || git.progress?.action === 'undoCommit'} report={report} {...viewer} close={() => close(active)} />}
            {diff && selected && <Suspense fallback={<Loading label={t('loading')} />}>
              <DiffView version={!git.busy && !git.stale ? history : undefined} actions={{ run: git.run, restore: restore.confirmRestore, editingPaths,
                disabled: git.stale || git.busy || !git.enabled, pending: git.operation?.action }}
                key={JSON.stringify([visit, selected, current?.path, current?.branch, current?.commit, diff.file.id, diff.side])} link={diffLink} id={selected} position={position} {...diff} {...viewer} />
            </Suspense>}
            {historical && owner && <Suspense fallback={<Loading label={t('loading')} />}>
              <DiffView key={JSON.stringify([visit, owner.id, owner.path, owner.branch, owner.commit, historical.file])} link={diffLink} id={owner.id} position={position}
                history={historical} name={owner.name} {...viewer} />
            </Suspense>}
            {restore.dialog}
            {pending && <Modal title={t(pending.title ?? 'discardDraft')} description={t('discardHint')} closeLabel={t('close')}
              onDismiss={() => setPending(undefined)}>
              {pending.file && <p className="mb-3 break-all text-sm">{pending.file}</p>}
              {pending.files && <ul className="custom-scrollbar mb-3 max-h-[35dvh] overflow-auto text-sm">
                {pending.files.map(file => <li key={file}>{file}</li>)}
              </ul>}
              <button disabled={saving || disabled} className="action" onClick={pending.run}>{t('discardDraft')}</button>
            </Modal>}
            <div className="overview" hidden={!!source || !!records.entry || readingResults}>
              <ProjectList focusOrder={state?.focusOrder ?? []} key={space?.name} listRef={overview} onScroll={top => { if (!disabled && !source) memory.listTop = Math.max(0, top); }}
                notify={notices.notify} drafts={blocked} groups={state?.groups} organize={space ? groups => setSpace(old => old && ({ ...old, groups })) : undefined}
                added={space ? setAwaiting : undefined} deselect={() => navigate(undefined, null)} mutation={projectAction} projects={projects} selected={selected}
                select={(id, tab) => select(id, tab, 'preview')} connected={!disabled}
                expanded={expanded} setExpanded={setExpanded} filter={filter} setFilter={setFilter}
                openReview={project => navigate(undefined, project.id, review.show)}
                review={review} openService={output.openService} hasOutput={output.hasOutput} showOutput={output.showOutput} stopService={output.stopService}
                hasShell={id => shells.some(s => s.project === id)} terminal={output.openTerminal} openGraph={openGraph} />
            </div>
          </main>
          {scripts.panel}
          <section id="bottom" {...peek.panel('bottom')} aria-label={t('bottom')} style={{ height: sizes.bottom.value }}>
            {handle('bottom')}
            <Pane label={t('bottom')} value={output.panel} onChange={output.setPanel}
              tools={<>{output.tools}<IconButton label={t('collapseConsole')} disabled={disabled} onClick={() => {
                if (peek.floating === 'bottom') peek.dismiss();
                else save({ bottomOpen: false });
              }}><X size={15} /></IconButton></>} tabs={[
              { id: 'terminal', label: t('terminal'), icon: Terminal, content: bottomVisible && state &&
                <TerminalNavigation value={{ platform: state.runtime.platform, projects, review: state.review, foreground: reviewForeground, open: openTerminalPath }}>
                  {output.terminal}
                </TerminalNavigation> },
              { id: 'tasks', label: t('runTasks'), icon: Activity, content: tasks.length ?
                <ul className="empty custom-scrollbar overflow-auto">{tasks.map(({ project, label }) => <li key={project.id}>
                  <button type="button" className="status-action" title={t('showOutput')} onClick={() => output.showOutput(project)}>
                    {project.name} · {label}
                  </button>
                </li>)}</ul> :
                empty(t('noTasks')) },
            ]} />
          </section>
        </div>
        <aside id="right" {...peek.panel('right')} hidden={!rightVisible} inert={!rightVisible} data-preview={!visibleLayout.rightOpen && peekRight || undefined}
          style={{ '--side-size': sizes.right.value + 'px' } as React.CSSProperties} aria-label={t('right')}>
          {handle('right')}
          <Pane label={t('right')} value={graphPreview ? 'files' : right} retain={graphPreview ? right : undefined}
            tools={sidebarTools('right')} onChange={id => {
              if (graphPreview && id === 'files') return;
              if (graphPreview && !layout.rightOpen && !peek.pinned('right')) save({ rightOpen: true });
              setRight(id);
            }} order={layout.rightOrder && !layout.rightOrder.includes('records') ? [...layout.rightOrder, 'records'] : layout.rightOrder}
            reorder={disabled ? undefined : ids => save({ rightOrder: ids as Layout['rightOrder'] })} tabs={[
            { id: 'details', label: t('details'), icon: Info, content: <ProjectDetails project={current} mutation={projectAction}
              key={graphKey} open={open} opened={lists.strip.map(item => item.path)} notify={notices.notify}
              blocked={fileTabs.saving || !!check || git.progress?.action === 'switchBranch' || git.progress?.action === 'renameBranch' || git.progress?.action === 'undoCommit'}
              client={client} homepage={current && state && projectHomepage(current, projects, state.review)} /> },
            { id: 'review', label: t('review'), icon: ClipboardCheck, content: <ReviewDraft.Provider value={reportReview}>
              <ReviewSource value={{ ...sourceLink, blocked: sourceLink.blocked || replacing || fileComposing }}>{review.panel}</ReviewSource>
            </ReviewDraft.Provider> },
            { id: 'records', label: t('records'), icon: NotebookPen, count: records.count, content: state && (current || projects.length) ?
              <Suspense fallback={<Loading compact label={t('loading')} />}>
                <ReviewDraft.Provider value={reportReview}><Records key={JSON.stringify([current?.id, current?.path])} project={current} projects={projects}
                  all={!!shared.allNotes} scope={allNotes => saveShared({ allNotes })} list={records}
                  open={records.open}
                  settings={state.review.revision} archive={state.archiveRevision} choice={review.choice} /></ReviewDraft.Provider>
              </Suspense> : empty(t('recordProject')) },
            { id: 'files', label: t('files'), icon: Files, content: graphPreview && graphActive &&
              current && current.id === graphPreview.selection.project ?
              <Suspense fallback={<Loading label={t('loading')} />}>
                <DiffView key={JSON.stringify([current.id, graphPreview.selection.target, graphPreview.selection.file])}
                  id={current.id} name={current.name} position={graphPreview.position} history={graphPreview.selection}
                  link={diffLink}
                  wrapped={wrapped} toggle={() => setWrapped(v => !v)} close={() => previewGraphFile()} />
              </Suspense> : <FileTabs key={graphKey} {...fileTabs} sidebar /> },
          ]} />
        </aside>
      </div>
      {conflict && <ConflictEditor target={conflict} update={setConflict} git={git} locked={!!check || disabled}
        blocked={editingPaths.includes(conflict.file.path)} />}
      <GitErrorDialog projects={registered} review={id => select(id, 'git')} />
      {notices.banners}
      <footer className="statusbar flex items-center gap-2 text-xs">
        {client === 'desktop' && <UpdateButton drafts={restartDrafts}
          offline={disabled} busy={saving || !!pending || !!check || output.busy} transferring={transferring} />}
        <div className="status-left">
          <GitOperationStatus projects={registered} />
          {git.project && <BranchStatus key={git.project.id} git={git} drafts={blocked(git.project.id)}
            projects={projects} jump={search.disabled || replacing ? undefined : id => select(id, undefined, 'resume')}
            openGit={() => select(git.project!.id, 'git')} graph={fileTabs.saving || check ? undefined : showGraph} />}
          {shells.length > 0 && <InlineTip label={t('activeShells', { count: shells.length })}><button type="button" className="status-action shrink-0" aria-label={t('activeShells', { count: shells.length })}
            onClick={() => output.activate(
              (shells.find(s => s.id === output.selected) ?? shells.find(s => s.project === selected) ?? shells[0]!).id
            )}><Terminal size={14} aria-hidden />{shells.length}</button></InlineTip>}
          {running.length > 0 && <InlineTip label={running.map(task => task.project.name + ' · ' + task.label).join('\n')}><button type="button" className="status-action shrink-0"
            aria-label={t('activeTasks', { count: running.length })}
            onClick={() => {
              if (running.length === 1) return output.showOutput(running[0]!.project);
              output.setPanel('tasks');
              if (!layout.bottomOpen) save({ bottomOpen: true });
            }}><Activity size={14} aria-hidden />{running.length}</button></InlineTip>}
          {scripts.button}
          {active && <EditorStatus key={JSON.stringify([visit, active.project, active.path])} report={metrics} />}
        </div>
        {notices.bell}
        {status(output.showOutput)}
        {state && <StatusClock mode={state.preferences.clock} />}
      </footer>
    </div>
    </CommandWorkspace>
    </ScriptActions>
  );
}
