import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Eraser, FolderOpen, House, Plus, List, Pencil, Settings2, Square, Terminal, Trash2 } from 'lucide-react';
import { consoleAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ConsoleAction, LogPosition, Project, TerminalSession, WorkspaceSnapshot } from '@twist/types';
import { IconButton, Loading, Modal, SelectMenu } from '@twist/ui';
import { useServiceStop } from './service-stop';
import { useLogPanel } from './log-panel';
import './console.css';

const TerminalView = lazy(() => import('./terminal-view'));

type Dialog = { kind: 'start'; project?: Project } | { kind: 'settings' } | { kind: 'rename' | 'end'; session: TerminalSession };

function remembered(): Record<number, string> {
  try { return JSON.parse(sessionStorage.getItem('twist.terminals') ?? '{}') ?? {}; } catch { return {}; }
}

export function useConsole(state: WorkspaceSnapshot | undefined, current: Project | undefined, reveal: () => void, floating: boolean) {
  const { t } = useLocale();
  const [panel, setPanel] = useState('terminal');
  const [choices, setChoices] = useState(remembered);
  const [listed, setListed] = useState(true);
  const [name, setName] = useState('');
  const owner = current?.id ?? 0;
  useEffect(() => {
    try { sessionStorage.setItem('twist.terminals', JSON.stringify(choices)); } catch {}
  }, [choices]);
  const [log, setLog] = useState<number>();
  const logPosition = useRef<LogPosition | undefined>(undefined);
  const [visit, setVisit] = useState(0);
  const clearScreen = useRef<(() => void) | undefined>(undefined);
  const [dialog, setDialog] = useState<Dialog>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState('');
  const sessions = state?.terminals ?? [];
  const projects = state?.projects ?? [];
  const stopService = useServiceStop(sessions, projects);
  const choice = typeof choices[owner] === 'string' ? choices[owner] : undefined;
  const active = choice?.startsWith('service:') ? sessions.find(s => s.service && !s.exit && choice === 'service:' + s.project)
    : choice ? sessions.find(s => s.id === choice) : sessions.find(s => (s.project ?? 0) === owner);
  const available = (s: TerminalSession) => projects.find(p => p.id === s.project && p.path === s.path && p.state !== 'missing');
  const service = active?.service && active.project !== null && !active.exit ? stopService(active.project, active.id) : undefined;
  const selected = active?.id ?? '';
  const inventory = state?.terminals.map(s => s.id).join(',');
  useEffect(() => {
    if (inventory === undefined) return;
    const ids = new Set(inventory.split(','));
    setChoices(old => {
      const keep = Object.entries(old).filter(([, id]) => typeof id === 'string' && (ids.has(id) || id.startsWith('service:')));
      return keep.length === Object.keys(old).length ? old : Object.fromEntries(keep);
    });
  }, [inventory]);
  useEffect(() => {
    if (active && choice !== selected) setChoices(old => old[owner] === choice ? { ...old, [owner]: selected } : old);
    if (!active && choice && state && sessions.length) setListed(true);
  }, [selected, choice, owner, sessions.length]);
  const exitedProject = active?.exit && available(active);
  const project = projects.find(p => p.id === active?.project) ?? current;
  const logs = useLogPanel(projects, log ?? current?.id, setLog, logPosition, visit);
  const folder = state?.terminalDirectory;
  const target = dialog?.kind === 'start' ? dialog.project : undefined;
  const path = target?.path ?? folder?.path;
  const action = dialog?.kind === 'rename' ? 'renameTerminal' : dialog?.kind === 'end' ? 'removeTerminal' :
    dialog?.kind === 'settings' ? 'terminalSettings' : 'newTerminal';

  function show(next?: Dialog) {
    setError('');
    setDialog(next);
  }
  function activate(id: string) {
    const target = sessions.find(s => s.id === id);
    setChoices(old => target ? { ...old, [owner]: id, [target.project ?? 0]: id } : { ...old, [owner]: id });
    setListed(true);
    setPanel('terminal');
    reveal();
  }
  function openTerminal(project?: Project) {
    const id = project?.id ?? null;
    const existing = active?.project === id && !active.exit ? active :
      sessions.find(s => s.id === choices[id ?? 0] && s.project === id && !s.exit)
      ?? sessions.find(s => s.project === id && !s.exit) ?? sessions.find(s => s.project === id);
    if (existing) activate(existing.id);
    else show({ kind: 'start', project });
  }
  function openLogs(project: Project) {
    setLog(project.id);
    setPanel('logs');
    reveal();
  }
  function remove(session: TerminalSession) {
    if (session.exit) void run({ action: 'removeTerminal', session: session.id, clients: 0, exited: true });
    else show({ kind: 'end', session });
  }
  async function run(request: ConsoleAction) {
    if (sending.current || !state) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await consoleAction(request);
      if (request.action === 'start' && result.session) {
        activate(result.session);
        setChoices(old => ({ ...old, [request.project ?? 0]: result.session! }));
        show();
      } else if (request.action === 'removeTerminal') {
        setChoices(old => Object.fromEntries(Object.entries(old).filter(([, id]) => id !== request.session)));
        show();
      } else if (request.action === 'rename') {
        show();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally { sending.current = false; setBusy(false); }
  }

  const modal = dialog && <Modal title={t(action)} closeLabel={t('close')} onDismiss={() => { if (!busy) show(); }}
    description={t(dialog.kind === 'rename' ? 'terminalName' : dialog.kind === 'end' ?
      dialog.session.service ? 'removeServiceHint' : 'endTerminalHint' : dialog.kind === 'settings' ? 'terminalDirectoryHint' : 'terminalHint')}>
    <div className="confirm-action">
      {dialog.kind === 'start' && <SelectMenu label={t('directory')} disabled={busy || !state}
        options={[{ value: 'home', label: t('standaloneTerminal') }, ...projects.filter(p => p.state !== 'missing')
          .map(p => ({ value: String(p.id), label: [p.name, p.branch].filter(Boolean).join(' · ') }))]}
        value={target ? String(target.id) : 'home'} onChange={id => {
          show({ kind: 'start', project: projects.find(p => String(p.id) === id) });
        }} />}
      <code>{'session' in dialog ? [dialog.session.name, '#' + dialog.session.number, dialog.session.path].filter(Boolean).join(' · ') : path}</code>
      {dialog.kind === 'rename' && <form className="flex gap-2" onSubmit={e => {
        e.preventDefault();
        if (name.trim()) void run({ action: 'rename', session: dialog.session.id, name });
      }}>
        <input className="session-name min-w-0" aria-label={t('terminalName')} maxLength={60} value={name} autoFocus
          onChange={e => setName(e.target.value)} />
        <button className="action primary" disabled={busy || !name.trim() || !sessions.some(s => s.id === dialog.session.id && !s.exit)}>{t('save')}</button>
      </form>}
      {!('session' in dialog) && !target && <div className="flex flex-wrap gap-2">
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
      {dialog.kind === 'end' && <>
        <p>{t('terminalClients', { count: dialog.session.clients })}</p>
        <div className="flex justify-end gap-2">
          <button className="action" disabled={busy} onClick={() => show()}>{t('restartCancel')}</button>
          <button className="action" disabled={busy || !sessions.some(s => s.id === dialog.session.id && !s.exit)}
            onClick={() => void run({ action: 'removeTerminal', session: dialog.session.id, clients: dialog.session.clients,
              exited: false })}>{t('removeTerminal')}</button>
        </div>
      </>}
    </div>
  </Modal>;

  return {
    panel, setPanel, activate, modal, openTerminal, openLogs, selected, log, logPosition,
    stopService,
    openService(p: Project) {
      const key = 'service:' + p.id;
      activate(key);
      setChoices(old => ({ ...old, [p.id]: key }));
    },
    restore(next: string, session: string, project?: number, position?: LogPosition, target?: number) {
      logPosition.current = position;
      setVisit(n => n + 1);
      setPanel(next);
      setLog(project);
      setChoices(old => ({ ...old, [target ?? 0]: session }));
    },
    tools: panel === 'logs' ? logs.tools : panel === 'terminal' && <div className="console-tools custom-scrollbar">
        {listed && <SessionTabs sessions={sessions} projects={projects} selected={selected} activate={activate} remove={remove} busy={busy} />}
        {!!sessions.length && <IconButton label={t('terminalList')} aria-pressed={listed} onClick={() => setListed(!listed)}>
          <List size={15} />
        </IconButton>}
        {active && !active.exit && <IconButton label={t('renameTerminal')} onClick={() => {
          setName(active.name ?? '');
          show({ kind: 'rename', session: active });
        }}><Pencil size={14} /></IconButton>}
        <IconButton label={t('newTerminal')} disabled={!state} onClick={() => show({ kind: 'start',
          project: project?.state !== 'missing' && active?.project !== null ? project : undefined })}>
          <Plus size={16} />
        </IconButton>
        <IconButton label={t('terminalSettings')} disabled={!state} onClick={() => show({ kind: 'settings' })}>
          <Settings2 size={15} />
        </IconButton>
        {active && <IconButton label={t('clearScreen')} onClick={() => clearScreen.current?.()}>
          <Eraser size={15} />
        </IconButton>}
        {service && <IconButton label={t('stop')} loading={service.busy} disabled={!service.stop}
          onClick={service.stop}><Square size={13} /></IconButton>}
      </div>,
    terminal: <div className="console-panel">
      {!dialog && error && <p className="error" role="alert">{t(error)}</p>}
      {service?.error && <p className="error" role="alert">{t(service.error)}</p>}
      {active ? <Suspense fallback={<Loading label={t('loading')} />}>
        <TerminalView key={active.id} session={active.id} floating={floating} clearScreen={clearScreen} />
      </Suspense> : <p className="empty">{t(sessions.length ? 'selectTerminal' : 'noTerminal')}</p>}
      {active?.exit && <span className="muted" role="status">
        {t('failed')} · {active.exit.signal ?? active.exit.exitCode} · {t('readOnly')}
        <button className="action" disabled={busy || !exitedProject} onClick={() => {
          if (exitedProject) void run({ action: 'start', project: exitedProject.id, version: exitedProject.version });
        }}>{t('newTerminal')}</button>
      </span>}
    </div>,
    logs: logs.content,
  };
}

function SessionTabs({ sessions, projects, selected, activate, remove, busy }: {
  remove: (session: TerminalSession) => void; busy: boolean;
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
      return <div key={s.id} className="flex items-center">
        <button type="button" onClick={() => activate(s.id)} aria-pressed={selected === s.id}
        title={s.path + ' · ' + t('terminalClients', { count: s.clients })}>
        <Terminal size={13} aria-label={s.service ? t('service') : t('terminal')} />
        <span className="truncate">{s.name || (s.service ? name + ' · ' + t('service') : name)}</span>#{s.number}
        {s.exit && <span className="muted">{t('failed')}</span>}
        {s.clients > 1 && <span className="accent">{t('terminalClients', { count: s.clients })}</span>}
      </button>
      <IconButton disabled={busy} label={t(s.exit ? 'clearTerminal' : 'removeTerminal') + ' #' + s.number}
        onClick={() => remove(s)}><Trash2 size={14} /></IconButton>
      </div>;
    })}
  </div>;
}
