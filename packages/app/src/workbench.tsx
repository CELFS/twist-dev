import { useEffect, useEffectEvent, useState } from 'react';
import { create } from 'zustand';
import {
  Activity, ClipboardCheck, Files, GitBranch, Info,
  Layers3, LayoutGrid, Logs, PanelBottom, PanelLeft, PanelRight, Terminal,
} from 'lucide-react';
import { defaultLayout } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind, Layout, Panel, WorkspaceSnapshot } from '@twist/types';
import { IconButton, Pane, ResizeHandle, ToggleMenu } from '@twist/ui';
import { fitLayout, panelKeys, shortcutPanel, shortcuts, visibility } from './layout';
import { ServicePanel } from './service-panel';
import { ProjectDetails, ProjectList } from './project-list';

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
  const tasks = projects.filter(p => p.state === 'installing' || p.task);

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
      <header className="topbar flex items-center gap-2 border-b px-3">
        <Layers3 size={21} className="accent" aria-hidden />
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
          <Pane label={t('left')} tabs={[
            { id: 'files', label: t('files'), icon: Files, content: empty(t('noFiles')) },
            { id: 'git', label: t('git'), icon: GitBranch, content: empty(t('noRepository')) },
          ]} />
          {handle('left')}
        </aside>
        <div className="center">
          <main className="custom-scrollbar">
            <div className="overview">
              <ProjectList projects={projects} selected={selected} select={setSelected} connected={!disabled} />
              <ServicePanel state={state} client={client} />
            </div>
          </main>
          <section id="bottom" hidden={!layout.bottomOpen} aria-label={t('bottom')} style={{ height: sizes.bottom.value }}>
            {handle('bottom')}
            <Pane label={t('bottom')} tabs={[
              { id: 'terminal', label: t('terminal'), icon: Terminal, content: empty(t('noTerminal')) },
              { id: 'logs', label: t('logs'), icon: Logs, content: empty(t('noLogs')) },
              { id: 'tasks', label: t('tasks'), icon: Activity, content: tasks.length ?
                <ul className="empty">{tasks.map(p => <li key={p.id}>{p.name} · {t(p.task ?? p.state)}</li>)}</ul> :
                empty(t('noTasks')) },
            ]} />
          </section>
        </div>
        <aside id="right" hidden={!layout.rightOpen} style={{ width: sizes.right.value }} aria-label={t('right')}>
          {handle('right')}
          <Pane label={t('right')} tabs={[
            { id: 'details', label: t('details'), icon: Info, content: <ProjectDetails project={current} /> },
            { id: 'review', label: t('review'), icon: ClipboardCheck, content: empty(t('noReview')) },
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
