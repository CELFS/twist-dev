import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useState } from 'react';
import { create } from 'zustand';
import {
  Activity, ClipboardCheck, Files, GitBranch, Info,
  LayoutGrid, Logs, PanelBottom, PanelLeft, PanelRight, Terminal,
} from 'lucide-react';
import { defaultLayout } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind, Layout, Panel, WorkspaceSnapshot } from '@twist/types';
import { IconButton, Modal, Pane, ResizeHandle, SelectMenu, ToggleMenu } from '@twist/ui';
import { fitLayout, panelKeys, shortcutPanel, shortcuts, visibility } from './layout';
import { useConsole } from './console-panel';
import { ServicePanel } from './service-panel';
import { ProjectDetails, ProjectList } from './project-list';
import { useReview } from './review-panel';
import { GitPanel, resolveDiff, useGit, type DiffSelection } from './git-panel';
import { FilePanel, FileView } from './file-panel';
import './source.css';

const DiffView = lazy(() => import('./diff-view').then(module => ({ default: module.DiffView })));
type Source = DiffSelection | { kind: 'file'; path: string };
const icons = { left: PanelLeft, right: PanelRight, bottom: PanelBottom };
const useView = create<{
  width: number;
  height: number;
  preview: Partial<Record<Panel, number>>;
}>(() => ({ width: window.innerWidth, height: window.innerHeight, preview: {} }));

interface WorkbenchProps {
  state?: WorkspaceSnapshot;
  layout: Layout;
  client: ClientKind;
  settings: React.ReactNode;
  status: React.ReactNode;
  save: (change: Partial<Layout>) => void;
}

export function Workbench({ state, layout, client, settings, status, save }: WorkbenchProps) {
  const { t } = useLocale();
  const { width, height, preview } = useView();
  const sizes = fitLayout({ ...layout, ...preview }, width, height);
  const mac = navigator.platform.startsWith('Mac');
  const disabled = !state;
  const projects = state?.projects ?? [];
  const [selected, setSelected] = useState<number>();
  const current = projects.find(p => p.id === selected);
  const output = useConsole(state, current, () => {
    if (!layout.bottomOpen) save({ bottomOpen: true });
  });
  const tasks = projects.filter(p => p.state === 'installing' || p.task);
  const [right, setRight] = useState('details');
  const review = useReview(state, () => {
    setRight('review');
    if (!layout.rightOpen) save({ rightOpen: true });
  });

  const [tab, setTab] = useState('files');
  const [source, setSource] = useState<Source>();
  const [wrapped, setWrapped] = useState(false);
  const [pending, setPending] = useState<{ run: () => void }>();
  const [{ dirty, saving }, setDraft] = useState({ dirty: false, saving: false });
  const report = useCallback((dirty: boolean, saving: boolean) => setDraft({ dirty, saving }), []);
  const git = useGit(current?.branch || current?.commit ? current : undefined, (layout.leftOpen && tab === 'git') || source?.kind === 'diff');
  const diff = source?.kind === 'diff' && git.status ? resolveDiff(git.status, source) : undefined;
  useEffect(() => {
    if (source?.kind !== 'diff' || !state) return;
    if (!current || current.state === 'missing' || (!current.branch && !current.commit) || (git.status && !diff)) setSource(undefined);
    else if (diff && diff.side !== source.side) setSource({ ...source, side: diff.side });
  }, [current, state, source, git.status, diff?.side]);
  useEffect(() => {
    if (!dirty && !saving) return;
    function prompt(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener('beforeunload', prompt);
    return () => window.removeEventListener('beforeunload', prompt);
  }, [dirty, saving]);

  function navigate(next?: Source, id = selected) {
    if (saving || (id === selected && next?.kind === 'file' && source?.kind === 'file' && source.path === next.path)) return;
    function run() {
      report(false, false);
      setSelected(id);
      setSource(next);
      setPending(undefined);
    }
    if (dirty) setPending({ run });
    else run();
  }
  function select(id: number, panel?: string) {
    if (id !== selected) navigate(undefined, id);
    if (panel) setTab(panel);
    if (!layout.leftOpen) save({ leftOpen: true });
  }
  const viewer = { close: () => navigate(), wrapped, toggle: () => setWrapped(v => !v) };
  const picker = projects.length > 0 && <div className="source-picker">
    <SelectMenu label={t('projects')} options={projects.map(p => ({
      value: String(p.id), label: [p.name, p.branch || p.commit].filter(Boolean).join(' · '),
    }))} value={current ? String(current.id) : t('projects')} onChange={id => select(Number(id))} disabled={saving} />
  </div>;

  function toggle(panel: Panel) {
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
    useView.setState({ preview: {} });
  }, [disabled, sizes.stacked, layout.leftOpen, layout.rightOpen, layout.bottomOpen]);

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
    if (!layout[visibility(panel)] || (sizes.stacked && panel !== 'bottom')) return null;
    return <ResizeHandle label={t('resize', { panel: t(panel) })} target={panel} {...sizes[panel]}
      axis={panel === 'bottom' ? 'y' : 'x'} reverse={panel !== 'left'} disabled={disabled}
      onPreview={size => useView.setState({ preview: size === null ? {} : { [panel]: size } })}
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
    <div className="workbench" data-stacked={sizes.stacked}>
      {output.modal}
      {review.dialog}
      <header className="topbar flex items-center gap-2 border-b px-3">
        <img src="/twist-dev.svg" width="24" height="24" alt="" className="shrink-0" />
        <strong className="whitespace-nowrap text-sm">Twist Dev</strong>
        <span className="muted ml-2 hidden border-l pl-4 text-xs sm:block">{t('workspace')}</span>
        <div role="group" aria-label={t('layout')} className="ml-auto flex items-center gap-1">
          {panelKeys.map((panel, i) => {
            const Icon = icons[panel];
            const item = items[i]!;
            return (
              <IconButton key={panel} label={item.label} hint={item.hint} aria-pressed={item.checked}
                aria-controls={panel} onClick={item.toggle} disabled={disabled}>
                <Icon size={17} aria-hidden />
              </IconButton>
            );
          })}
          <ToggleMenu items={items} disabled={disabled} action={{ label: t('resetLayout'), run: () => save(defaultLayout) }}
            trigger={<IconButton label={t('layout')}><LayoutGrid size={16} aria-hidden /></IconButton>} />
        </div>
        <div className="border-l pl-2">{settings}</div>
      </header>
      <div className="work-area custom-scrollbar">
        <aside id="left" hidden={!layout.leftOpen} style={{ width: sizes.left.value }} aria-label={t('left')}>
          <Pane label={t('left')} value={tab} onChange={setTab} tabs={[
            { id: 'files', label: t('files'), icon: Files, content: <>{picker}
              {layout.leftOpen && current ? <FilePanel key={current.id} id={current.id}
                selected={source?.kind === 'file' ? source.path : undefined}
                open={path => navigate({ kind: 'file', path })} /> : empty(t('noFiles'))}</> },
            { id: 'git', label: t('git'), icon: GitBranch, content: <>{picker}
              {current && (current.branch || current.commit) ? <GitPanel key={current.id} git={git}
                selected={source?.kind === 'diff' ? source : undefined} open={next => navigate(next)} /> : empty(t('noRepository'))}</> },
          ]} />
          {handle('left')}
        </aside>
        <div className="center">
          <main className="custom-scrollbar">
            {source?.kind === 'file' && selected && <FileView key={JSON.stringify([selected, source.path])}
              id={selected} path={source.path} connected={!!current && current.state !== 'missing'} paused={!!pending} report={report} {...viewer} />}
            {diff && selected && <Suspense fallback={empty(t('loading'))}>
              <DiffView key={JSON.stringify([selected, diff.file.path])} id={selected} {...diff} {...viewer} />
            </Suspense>}
            {pending && <Modal title={t('discardDraft')} description={t('discardHint')} closeLabel={t('close')}
              onDismiss={() => setPending(undefined)}>
              <button disabled={saving} className="action" onClick={pending.run}>{t('discardDraft')}</button>
            </Modal>}
            <div className="overview" hidden={source?.kind === 'file' || !!diff}>
              <ProjectList projects={projects} selected={selected} select={select} connected={!disabled}
                review={review} reviewing={layout.rightOpen && right === 'review'}
                terminal={output.openTerminal} logs={output.openLogs} />
              <ServicePanel state={state} client={client} />
            </div>
          </main>
          <section id="bottom" hidden={!layout.bottomOpen} aria-label={t('bottom')} style={{ height: sizes.bottom.value }}>
            {handle('bottom')}
            <Pane label={t('bottom')} value={output.panel} onChange={output.setPanel} tabs={[
              { id: 'terminal', label: t('terminal'), icon: Terminal, content: layout.bottomOpen && output.terminal },
              { id: 'logs', label: t('logs'), icon: Logs, content: layout.bottomOpen && output.logs },
              { id: 'tasks', label: t('tasks'), icon: Activity, content: tasks.length ?
                <ul className="empty">{tasks.map(p => <li key={p.id}>{p.name} · {t(p.task ?? p.state)}</li>)}</ul> :
                empty(t('noTasks')) },
            ]} />
          </section>
        </div>
        <aside id="right" hidden={!layout.rightOpen} style={{ width: sizes.right.value }} aria-label={t('right')}>
          {handle('right')}
          <Pane label={t('right')} value={right} onChange={setRight} tabs={[
            { id: 'details', label: t('details'), icon: Info, content: <ProjectDetails project={current} /> },
            { id: 'review', label: t('review'), icon: ClipboardCheck, content: review.panel },
          ]} />
        </aside>
      </div>
      <footer className="statusbar flex items-center gap-3 border-t px-3 text-xs">
        {status}
        <span className="muted ml-auto">{t(client)}</span>
        {state && <span className="muted font-mono">{state.runtime.node}</span>}
      </footer>
    </div>
  );
}
