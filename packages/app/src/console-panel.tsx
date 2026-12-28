import { useEffect, useRef, useState } from 'react';
import { Eraser, FolderOpen, House, Plus, List, Pencil, Settings2, Square, Columns2, Trash2 } from 'lucide-react';
import { consoleAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ConsoleAction, LogPosition, Project, TerminalSession, WorkspaceSnapshot } from '@twist/types';
import { IconButton, Modal, SelectMenu } from '@twist/ui';
import { useServiceStop } from './service-stop';
import { useLogPanel } from './log-panel';
import { TerminalPanes, type TerminalControls } from './terminal-panes';
import './console.css';

type Dialog = { kind: 'start'; project?: Project; split?: boolean } | { kind: 'settings' } | { kind: 'rename' | 'end'; session: TerminalSession };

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
    try {
      const ids = Object.entries(choices).filter(([, id]) => typeof id === 'string' && !id.startsWith('service:'));
      sessionStorage.setItem('twist.terminals', JSON.stringify(Object.fromEntries(ids)));
    } catch {}
  }, [choices]);
  const [log, setLog] = useState<number>();
  const logPosition = useRef<LogPosition | undefined>(undefined);
  const [visit, setVisit] = useState(0);
  const controls = useRef<TerminalControls>(new Map());
  const [split, setSplit] = useState<{ owner: number; ids: string[] }>();
  const [dialog, setDialog] = useState<Dialog>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState('');
  const sessions = state?.terminals ?? [];
  const projects = state?.projects ?? [];
  const stopService = useServiceStop(sessions, projects);
  const choice = typeof choices[owner] === 'string' ? choices[owner] : undefined;
  const pair = split?.owner === owner ? split.ids.flatMap(id => sessions.filter(s => s.id === id)) : [];
  const active = choice?.startsWith('service:') ? sessions.find(s => s.service && choice === 'service:' + s.project)
    : choice !== undefined ? sessions.find(s => s.id === choice) ?? pair[0] :
      pair[0] ?? sessions.find(s => (s.project ?? 0) === owner && !s.exit) ?? sessions.find(s => (s.project ?? 0) === owner);
  const panes = active && pair.includes(active) ? pair : active ? [active] : [];
  const service = active?.service && active.project !== null && !active.exit ? stopService(active.project, active.id) : undefined;
  const selected = active?.id ?? '';
  const inventory = state?.terminals.map(s => s.id).join(',');
  useEffect(() => {
    if (inventory === undefined) return;
    const ids = new Set(inventory.split(','));
    setSplit(old => old && old.ids.every(id => ids.has(id)) ? old : undefined);
    setChoices(old => {
      const keep = Object.entries(old).filter(([, id]) => typeof id === 'string' && (!id || ids.has(id) || id.startsWith('service:')));
      if (keep.length === Object.keys(old).length) return old;
      const next = Object.fromEntries(keep);
      if (pair.length === 1 && !next[owner]) next[owner] = pair[0]!.id;
      return next;
    });
  }, [inventory]);
  useEffect(() => {
    if (active && choice !== selected) setChoices(old => old[owner] === choice ? { ...old, [owner]: selected } : old);
    if (!active && choice && state && sessions.length) setListed(true);
  }, [selected, choice, owner, sessions.length]);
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
  function detach(id: string) {
    const other = panes.find(s => s.id !== id);
    setChoices(old => ({ ...old, [owner]: other?.id ?? '' }));
    setSplit(undefined);
    if (!other) setListed(true);
    else controls.current.get(other.id)?.focus();
  }
  function activate(id: string, beside = false) {
    if (beside && selected && selected !== id) setSplit({ owner, ids: [selected, id] });
    else if (panes.length === 2 && !panes.some(s => s.id === id)) {
      setSplit({ owner, ids: panes.map(s => s.id === selected ? id : s.id) });
    }
    const target = sessions.find(s => s.id === id);
    setChoices(old => target ? { ...old, [owner]: id, [target.project ?? 0]: id } : { ...old, [owner]: id });
    if (!panes.length) setListed(true);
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
    if (session.exit) void run({ action: 'removeTerminal', session: session.id, clients: 0, joins: session.joins, exited: true });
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
        activate(result.session, dialog?.kind === 'start' && dialog.split);
        setChoices(old => ({ ...old, [request.project ?? 0]: result.session! }));
        show();
      } else if (request.action === 'removeTerminal' || request.action === 'rename') {
        show();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally { sending.current = false; setBusy(false); }
  }

  const removing = dialog?.kind === 'end' ? sessions.find(s => s.id === dialog.session.id && !s.exit) : undefined;
  const modal = dialog && <Modal title={t(action)} closeLabel={t('close')} onDismiss={() => { if (!busy) show(); }}
    description={t(dialog.kind === 'rename' ? 'terminalName' : dialog.kind === 'end' ?
      dialog.session.service ? 'removeServiceHint' : 'endTerminalHint' : dialog.kind === 'settings' ? 'terminalDirectoryHint' : 'terminalHint')}>
    <div className="confirm-action">
      {dialog.kind === 'start' && <SelectMenu label={t('directory')} disabled={busy || !state}
        options={[{ value: 'home', label: t('standaloneTerminal') }, ...projects.filter(p => p.state !== 'missing')
          .map(p => ({ value: String(p.id), label: [p.name, p.branch].filter(Boolean).join(' · ') }))]}
        value={target ? String(target.id) : 'home'} onChange={id => {
          show({ kind: 'start', split: dialog.split, project: projects.find(p => String(p.id) === id) });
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
        <p role="status">{removing ? t('terminalClients', { count: removing.clients }) : t('outdated')}</p>
        <div className="flex justify-end gap-2">
          <button className="action" disabled={busy} onClick={() => show()}>{t('restartCancel')}</button>
          {removing && removing.joins !== dialog.session.joins ?
            <button className="action" disabled={busy} onClick={() => show({ kind: 'end', session: removing })}>
              {t('reviewViewers')}
            </button> :
            <button className="action" disabled={busy || !removing}
              onClick={() => removing && void run({ action: 'removeTerminal', session: removing.id, clients: removing.clients,
                joins: removing.joins, exited: false })}>{t('removeTerminal')}</button>}
        </div>
      </>}
    </div>
  </Modal>;

  return {
    panel, setPanel, activate, modal, openTerminal, openLogs, selected, log, logPosition,
    stopService, splitIds: panes.length === 2 ? panes.map(s => s.id) : undefined,
    openService(p: Project) {
      const key = 'service:' + p.id;
      activate(key);
      setChoices(old => ({ ...old, [p.id]: key }));
    },
    restore(next: string, session: string, project?: number, position?: LogPosition, target?: number, ids?: string[]) {
      setSplit(ids?.length === 2 && ids.includes(session) && ids.every(id => sessions.some(s => s.id === id))
        ? { owner: target ?? 0, ids } : undefined);
      logPosition.current = position;
      setVisit(n => n + 1);
      setPanel(next);
      setLog(project);
      setChoices(old => ({ ...old, [target ?? 0]: session }));
    },
    tools: panel === 'logs' ? logs.tools : panel === 'terminal' && <div className="console-tools custom-scrollbar">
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
        {active && panes.length < 2 && <IconButton label={t('splitTerminal')} disabled={!state || busy}
          onClick={() => show({ kind: 'start', split: true, project: projects.find(p => p.id === active.project && p.state !== 'missing') })}>
          <Columns2 size={15} />
        </IconButton>}
        {active && <IconButton label={t('clearScreen')} onClick={() => controls.current.get(active.id)?.clear()}>
          <Eraser size={15} />
        </IconButton>}
        {!listed && active && <IconButton label={t(active.exit ? 'clearTerminal' : 'removeTerminal') + ' #' + active.number}
          disabled={busy} onClick={() => remove(active)}><Trash2 size={14} /></IconButton>}
        {service && <IconButton label={t('stop')} loading={service.busy} disabled={!service.stop}
          onClick={service.stop}><Square size={13} /></IconButton>}
      </div>,
    terminal: <div className="console-panel">
      {!dialog && error && <p className="error" role="alert">{t(error)}</p>}
      {service?.error && <p className="error" role="alert">{t(service.error)}</p>}
      <TerminalPanes sessions={sessions} projects={projects} panes={panes} selected={selected}
        floating={floating} controls={controls} listed={listed} busy={busy} activate={activate} detach={detach} remove={remove}
        start={p => void run({ action: 'start', project: p.id, version: p.version })} />
    </div>,
    logs: logs.content,
  };
}
