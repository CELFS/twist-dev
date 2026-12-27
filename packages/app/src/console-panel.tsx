import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Eraser, FolderOpen, House, Plus, Settings2, Square, Terminal } from 'lucide-react';
import { consoleAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ConsoleAction, LogPosition, Project, TerminalSession, WorkspaceSnapshot } from '@twist/types';
import { IconButton, Loading, Modal, SelectMenu } from '@twist/ui';
import { useLogPanel } from './log-panel';
import './console.css';

const TerminalView = lazy(() => import('./terminal-view'));

type Dialog = { kind: 'start'; project?: Project } | { kind: 'settings' } | { kind: 'end'; session: TerminalSession };

function remembered() {
  try { return sessionStorage.getItem('twist.terminal') ?? ''; } catch { return ''; }
}

export function useConsole(state: WorkspaceSnapshot | undefined, current: Project | undefined, reveal: () => void, floating: boolean) {
  const { t } = useLocale();
  const [panel, setPanel] = useState('terminal');
  const [selected, setSelected] = useState(remembered);
  const [log, setLog] = useState<number>();
  const logPosition = useRef<LogPosition | undefined>(undefined);
  const [visit, setVisit] = useState(0);
  const clearScreen = useRef<(() => void) | undefined>(undefined);
  const [dialog, setDialog] = useState<Dialog>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sessions = state?.terminals ?? [];
  const active = sessions.find(s => s.id === selected);
  const projects = state?.projects ?? [];
  const project = projects.find(p => p.id === active?.project) ?? current;
  const logs = useLogPanel(projects, log ?? current?.id, setLog, logPosition, visit);
  const folder = state?.terminalDirectory;
  const target = dialog?.kind === 'start' ? dialog.project : undefined;
  const path = target?.path ?? folder?.path;
  const action = dialog?.kind === 'end' ? 'endTerminal' : dialog?.kind === 'settings' ? 'terminalSettings' : 'newTerminal';

  function show(next?: Dialog) {
    setError('');
    setDialog(next);
  }
  function activate(id: string) {
    setSelected(id);
    try { sessionStorage.setItem('twist.terminal', id); } catch {}
    setPanel('terminal');
    reveal();
  }
  function openTerminal(project?: Project) {
    const id = project?.id ?? null;
    const existing = active?.project === id ? active : sessions.find(s => s.project === id);
    if (existing) activate(existing.id);
    else show({ kind: 'start', project });
  }
  function openLogs(project: Project) {
    setLog(project.id);
    setPanel('logs');
    reveal();
  }
  async function run(request: ConsoleAction) {
    if (busy || !state) return;
    setBusy(true);
    setError('');
    try {
      const result = await consoleAction(request);
      if (request.action === 'start' && result.session) {
        activate(result.session);
        show();
      } else if (request.action === 'end') {
        if (selected === request.session) activate('');
        show();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  }

  const modal = dialog && <Modal title={t(action)} closeLabel={t('close')} onDismiss={() => { if (!busy) show(); }}
    description={t(dialog.kind === 'end' ? 'endTerminalHint' : dialog.kind === 'settings' ? 'terminalDirectoryHint' : 'terminalHint')}>
    <div className="confirm-action">
      {dialog.kind === 'start' && <SelectMenu label={t('directory')} disabled={busy || !state}
        options={[{ value: 'home', label: t('standaloneTerminal') }, ...projects.filter(p => p.state !== 'missing')
          .map(p => ({ value: String(p.id), label: [p.name, p.branch].filter(Boolean).join(' · ') }))]}
        value={target ? String(target.id) : 'home'} onChange={id => {
          show({ kind: 'start', project: projects.find(p => String(p.id) === id) });
        }} />}
      <code>{dialog.kind === 'end' ? dialog.session.path : path}</code>
      {dialog.kind !== 'end' && !target && <div className="flex flex-wrap gap-2">
        <button className="action" disabled={busy || !state} onClick={() => void run({ action: 'choose' })}>
          <FolderOpen size={14} />{t('chooseTerminalDirectory')}
        </button>
        <button className="action" disabled={busy || !state} onClick={() => void run({ action: 'home' })}>
          <House size={14} />{t('restoreHome')}
        </button>
      </div>}
      {error && <p className="error" role="alert">{t(error)}</p>}
      {dialog.kind === 'start' && <button className="action primary" disabled={busy || !folder}
        onClick={() => void run({ action: 'start', project: target?.id ?? null, version: target?.version ?? folder!.version })}>
        {t('newTerminal')}
      </button>}
      {dialog.kind === 'end' && <button className="action" disabled={busy || !state}
        onClick={() => void run({ action: 'end', session: dialog.session.id })}>{t('endTerminal')}</button>}
    </div>
  </Modal>;

  return {
    panel, setPanel, modal, openTerminal, openLogs, selected, log, logPosition,
    restore(next: string, session: string, project?: number, position?: LogPosition) {
      logPosition.current = position;
      setVisit(n => n + 1);
      setPanel(next);
      setLog(project);
      setSelected(session);
      try { sessionStorage.setItem('twist.terminal', session); } catch {}
    },
    tools: panel === 'logs' ? logs.tools : panel === 'terminal' && <div className="console-tools custom-scrollbar">
        <SessionTabs sessions={sessions} projects={projects} selected={selected} activate={activate} />
        {project && <IconButton label={t('newProjectTerminal', { name: project.name })} disabled={project.state === 'missing'}
          onClick={() => show({ kind: 'start', project })}><Terminal size={16} /></IconButton>}
        <IconButton label={t('newStandalone')} disabled={!state} onClick={() => show({ kind: 'start' })}>
          <Plus size={16} />
        </IconButton>
        <IconButton label={t('terminalSettings')} disabled={!state} onClick={() => show({ kind: 'settings' })}>
          <Settings2 size={15} />
        </IconButton>
        {active && <IconButton label={t('clearScreen')} onClick={() => clearScreen.current?.()}>
          <Eraser size={15} />
        </IconButton>}
        {active && <IconButton label={t('endTerminal')} onClick={() => show({ kind: 'end', session: active })}>
          <Square size={13} />
        </IconButton>}
      </div>,
    terminal: <div className="console-panel">
      {active ? <Suspense fallback={<Loading label={t('loading')} />}>
        <TerminalView key={active.id} session={active.id} floating={floating} clearScreen={clearScreen} />
      </Suspense> : <p className="empty">{t(sessions.length ? 'selectTerminal' : 'noTerminal')}</p>}
    </div>,
    logs: logs.content,
  };
}

function SessionTabs({ sessions, projects, selected, activate }: {
  sessions: TerminalSession[]; projects: Project[]; selected: string; activate: (id: string) => void;
}) {
  const { t } = useLocale();
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bar.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected, sessions.length]);
  return <div className="session-tabs custom-scrollbar" ref={bar}>
    {sessions.map(s => {
      const name = s.project === null ? t('standaloneTerminal') :
        projects.find(p => p.id === s.project)?.name ?? s.path.split('/').at(-1);
      return <button key={s.id} type="button" onClick={() => activate(s.id)} aria-pressed={selected === s.id}
        title={s.path + ' · ' + t('terminalClients', { count: s.clients })}>
        <span className="truncate">{name}</span>#{s.number}
        {s.clients > 1 && <span className="accent">{t('terminalClients', { count: s.clients })}</span>}
      </button>;
    })}
  </div>;
}
