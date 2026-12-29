import { useEffect, useRef, useState } from 'react';
import { Eraser, FolderOpen, House, Plus, List, Logs, Pencil, Search, Settings2, Square, Columns2, Trash2 } from 'lucide-react';
import { consoleAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ConsoleAction, LogPosition, Project, ProjectView, TerminalLayout, TerminalSession, WorkspaceSnapshot, WorkspaceView } from '@twist/types';
import { IconButton, Modal, SelectMenu } from '@twist/ui';
import { useServiceStop } from './service-stop';
import { useLogPanel } from './log-panel';
import { OutputCopy } from './output-copy';
import { TerminalPanes, type TerminalControls } from './terminal-panes';
import { rememberedTerminals, rememberTerminals, resolveTerminals, terminalLayout } from './terminal-layout';
import './console.css';

type Dialog = { kind: 'start'; project?: Project; split?: boolean; source?: TerminalSession } | { kind: 'settings' } | { kind: 'rename' | 'end'; session: TerminalSession; checked?: boolean };

export function useConsole(state: WorkspaceSnapshot | undefined, current: Project | undefined, reveal: () => void, floating: boolean, registered: Project[]) {
  const { t } = useLocale();
  const [panel, setPanel] = useState('terminal');
  const [initial] = useState(rememberedTerminals);
  const [choices, setChoices] = useState(initial.choices);
  const [layout, setLayout] = useState(initial.layout);
  function resize(change: Partial<TerminalLayout>) {
    setLayout(old => ({ ...old, ...change }));
  }
  const [name, setName] = useState('');
  const owner = current?.id ?? 0;
  useEffect(() => rememberTerminals(choices, layout), [choices, layout]);
  const [log, setLog] = useState<number>();
  const logPosition = useRef<LogPosition | undefined>(undefined);
  const [visit, setVisit] = useState(0);
  const controls = useRef<TerminalControls>(new Map());
  const [focus, setFocus] = useState<{ id: string; complete(): void }>();
  const [remember, setRemember] = useState(false);
  const [dialog, setDialog] = useState<Dialog>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState('');
  const sessions = state?.terminals ?? [];
  const projects = state?.projects ?? [];
  const stopService = useServiceStop(sessions, registered);
  const choice = choices[owner];
  const view = choice && resolveTerminals(choice, sessions);
  const active = view ? sessions.find(s => s.id === view.selected) :
    sessions.find(s => (s.project ?? 0) === owner && !s.exit) ?? sessions.find(s => (s.project ?? 0) === owner);
  const panes = view?.split ? view.split.flatMap(id => sessions.filter(s => s.id === id)) : active ? [active] : [];
  const listed = layout.listed || !active;
  const service = active?.service && active.project !== null && !active.exit ? stopService(active.project, active.id) : undefined;
  const selected = active?.id ?? '';
  const inventory = state?.terminals.map(s => s.id).join(',');
  useEffect(() => {
    if (inventory === undefined) return;
    setChoices(old => Object.fromEntries(Object.entries(old).map(([id, entry]) => [id, resolveTerminals(entry, sessions)])));
  }, [inventory]);
  useEffect(() => {
    if (!choice && active) setChoices(old => old[owner] ? old : { ...old, [owner]: { selected } });
    if (choice?.selected.startsWith('service:') && active && view) {
      setChoices(old => old[owner] === choice ? { ...old, [owner]: view } : old);
    }
  }, [selected, choice, owner, sessions.length]);
  const project = projects.find(p => p.id === active?.project) ?? current;
  const serviceProject = active?.service && registered.find(p => p.id === active.project);
  const extra = log && !projects.some(p => p.id === log) && registered.find(p => p.id === log);
  const logs = useLogPanel(extra ? [...projects, extra] : projects, log ?? current?.id, setLog, logPosition, visit, sessions, state?.previews);
  const folder = state?.terminalDirectory;
  const target = dialog?.kind === 'start' ? dialog.project : undefined;
  const source = dialog?.kind === 'start' ? dialog.source : undefined;
  const path = source?.cwd ?? target?.path ?? folder?.path;
  const action = dialog?.kind === 'rename' ? 'renameTerminal' : dialog?.kind === 'end' ? 'removeTerminal' :
    dialog?.kind === 'settings' ? 'terminalSettings' : 'newTerminal';

  function show(next?: Dialog) {
    setError('');
    setRemember(false);
    setDialog(next);
  }
  const splitTerminal = active && panes.length < 2 ? () => show({ kind: 'start', split: true,
    source: active.cwd ? active : undefined, project: projects.find(p => p.id === active.project && p.state !== 'missing') }) : undefined;
  function detach(id: string) {
    const other = panes.find(s => s.id !== id);
    setChoices(old => ({ ...old, [owner]: { selected: other?.id ?? '' } }));
    if (!other) resize({ listed: true });
  }
  function activate(id: string, beside = false, project = sessions.find(s => s.id === id)?.project) {
    const replace = !panes.some(p => p.id === id);
    const slot = id.startsWith('service:') ? panes.find(p => p.service && p.project === project)?.id ?? selected : selected;
    const split = beside && selected && selected !== id ? [selected, id] :
      panes.length !== 2 ? undefined : panes.map(s => s.id === slot && replace ? id : s.id);
    setChoices(old => {
      const next = { ...old, [owner]: { selected: id, split } };
      const target = project ?? 0;
      if (project !== undefined && target !== owner && !old[target]?.split) next[target] = { selected: id };
      return next;
    });
    if (!panes.length) resize({ listed: true });
    setPanel('terminal');
    const request = { id, complete: () => setFocus(old => old === request ? undefined : old) };
    setFocus(request);
    reveal();
  }
  function openTerminal(project?: Project, direct?: boolean) {
    const id = project?.id ?? null;
    const existing = active?.project === id && !active.service ? active :
      sessions.find(s => s.id === choices[id ?? 0]?.selected && s.project === id && !s.service)
      ?? sessions.find(s => s.project === id && !s.service);
    if (existing) activate(existing.id);
    else if (direct && project) {
      if (busy || !folder) return;
      void run({ action: 'start', project: project.id, version: project.version }, () => {
        setPanel('terminal');
        reveal();
      });
    } else show({ kind: 'start', project });
  }
  function openLogs(project: Project) {
    setLog(project.id);
    setPanel('logs');
    reveal();
  }
  function remove(session: TerminalSession) {
    if (session.exit) void run({ action: 'removeTerminal', session: session.id, clients: 0, joins: session.joins, exited: true });
    else void run({ action: 'removeTerminal', session: session.id, clients: session.clients, joins: session.joins,
      exited: false, mode: 'try' });
  }
  async function run(request: ConsoleAction, onError?: () => void) {
    if (sending.current || !state) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await consoleAction(request);
      if ((request.action === 'start' || request.action === 'split') && result.session) {
        activate(result.session, dialog?.kind === 'start' && dialog.split, request.action === 'split' ? source?.project : request.project);
        show();
      } else if (request.action === 'removeTerminal' && result.confirm) {
        const session = sessions.find(s => s.id === request.session);
        if (session) show({ kind: 'end', session, checked: result.confirm === 'checked' });
      } else if (request.action === 'removeTerminal' || request.action === 'rename') {
        show();
      }
    } catch (err) {
      setError((err as Error).message);
      onError?.();
    } finally { sending.current = false; setBusy(false); }
  }

  const removing = dialog?.kind === 'end' ? sessions.find(s => s.id === dialog.session.id && !s.exit) : undefined;
  const exclusive = !!state && state.clients.desktop + state.clients.web === 1;
  const inspected = dialog && 'session' in dialog ? sessions.find(s => s.id === dialog.session.id) ?? dialog.session : undefined;
  const modal = dialog && <Modal title={t(action)} closeLabel={t('close')} onDismiss={() => { if (!busy) show(); }}
    description={t(dialog.kind === 'rename' ? 'terminalName' : dialog.kind === 'end' ?
      dialog.session.service ? 'removeServiceHint' : 'endTerminalHint' : dialog.kind === 'settings' ? 'terminalDirectoryHint' : 'terminalHint')}>
    <div className="confirm-action">
      {dialog.kind === 'start' && <SelectMenu label={t('directory')} disabled={busy || !state}
        options={[...(dialog.split && active?.cwd ? [{ value: 'cwd', label: t('splitHere', { number: active.number }) }] : []),
          { value: 'home', label: t('standaloneTerminal') }, ...projects.filter(p => p.state !== 'missing')
          .map(p => ({ value: String(p.id), label: [p.name, p.branch].filter(Boolean).join(' · ') }))]}
        value={source ? 'cwd' : target ? String(target.id) : 'home'} onChange={id => {
          show({ kind: 'start', split: dialog.split, source: id === 'cwd' ? active : undefined, project: projects.find(p => String(p.id) === id) });
        }} />}
      <code>{inspected ? [inspected.name, '#' + inspected.number, inspected.service ? inspected.path :
        inspected.cwd || t('terminalPathUnknown')].filter(Boolean).join(' · ') : path}</code>
      {dialog.kind === 'rename' && <form className="flex gap-2" onSubmit={e => {
        e.preventDefault();
        if (name.trim()) void run({ action: 'rename', session: dialog.session.id, name });
      }}>
        <input className="session-name min-w-0" aria-label={t('terminalName')} maxLength={60} value={name} autoFocus
          onChange={e => setName(e.target.value)} />
        <button className="action primary" disabled={busy || !name.trim() || !sessions.some(s => s.id === dialog.session.id && !s.exit)}>{t('save')}</button>
      </form>}
      {!('session' in dialog) && !target && !source && <div className="flex flex-wrap gap-2">
        <button className="action" disabled={busy || !state} onClick={() => void run({ action: 'choose' })}>
          <FolderOpen size={14} />{t('chooseTerminalDirectory')}
        </button>
        <button className="action" disabled={busy || !state} onClick={() => void run({ action: 'home' })}>
          <House size={14} />{t('restoreHome')}
        </button>
      </div>}
      {error && <p className="error" role="alert">{t(error)}</p>}
      {dialog.kind === 'start' && <button className="action primary" disabled={busy || !folder || !!source && source.id !== active?.id}
        onClick={() => void run(source ? { action: 'split', session: source.id, cwd: source.cwd! } :
          { action: 'start', project: target?.id ?? null, version: target?.version ?? folder!.version })}>
        {t('newTerminal')}
      </button>}
      {dialog.kind === 'end' && <>
        {removing && dialog.checked && removing.joins === dialog.session.joins &&
          removing.clients === dialog.session.clients && exclusive ?
          <label className="flex items-center gap-2"><input type="checkbox" checked={remember} disabled={busy}
            onChange={event => setRemember(event.target.checked)} />{t(removing.service ? 'skipService' : 'skipIdle')}</label> :
          <p role="status">{removing ? t('terminalClients', { count: removing.clients }) : t('outdated')}</p>}
        <div className="flex justify-end gap-2">
          <button className="action" disabled={busy} onClick={() => show()}>{t('restartCancel')}</button>
          {removing && (removing.joins !== dialog.session.joins || removing.clients !== dialog.session.clients) ?
            <button className="action" disabled={busy} onClick={() => show({ kind: 'end', session: removing })}>
              {t('reviewViewers')}
            </button> :
            <button className="action" disabled={busy || !removing}
              onClick={() => removing && void run({ action: 'removeTerminal', session: removing.id, clients: removing.clients,
                joins: removing.joins, exited: false, mode: dialog.checked && exclusive ? remember ? 'remember' : 'checked' : undefined })}>{t('removeTerminal')}</button>}
        </div>
      </>}
    </div>
  </Modal>;

  return {
    panel, setPanel, activate, modal, openTerminal, openLogs, selected, log, logPosition, busy,
    stopService, layout, splitIds: panes.length === 2 ? panes.map(s => s.id) : undefined,
    openService(p: Project) {
      const previous = sessions.find(s => s.project === p.id && s.service);
      activate('service:' + p.id + ':' + (previous?.id ?? ''), false, p.id);
    },
    showOutput(p: Project) {
      const live = sessions.find(s => s.project === p.id && s.service && !s.exit);
      if (live && p.state !== 'occupied' && !state?.previews.some(task => task.id === p.id && task.error)) activate(live.id);
      else openLogs(p);
    },
    switchProject(view?: ProjectView) {
      setLayout(terminalLayout(view?.terminalLayout ?? initial.layout));
      setPanel(view?.bottom ?? 'terminal');
      setLog(view?.log);
    },
    restore(view: WorkspaceView) {
      const target = view.selected ?? 0;
      const resolved = resolveTerminals({ selected: view.terminal, split: view.terminalSplit }, sessions);
      setChoices(old => {
        const next = { ...old };
        for (const item of view.projectViews ?? []) {
          next[item.project] = resolveTerminals({ selected: item.terminal, split: item.terminalSplit }, sessions);
        }
        next[target] = resolved;
        return next;
      });
      if (view.terminalLayout) setLayout(terminalLayout(view.terminalLayout));
      logPosition.current = view.logPosition;
      setVisit(n => n + 1);
      setPanel(view.bottom);
      setLog(view.log);
    },
    tools: panel === 'logs' ? logs.tools : panel === 'terminal' && <div className="console-tools custom-scrollbar">
        {!!sessions.length && <IconButton label={t('terminalList')} aria-pressed={listed} disabled={!active} onClick={() => resize({ listed: !listed })}>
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
        {splitTerminal && <IconButton label={t('splitTerminal')} disabled={!state || busy} onClick={splitTerminal}>
          <Columns2 size={15} />
        </IconButton>}
        {serviceProject && <IconButton label={t('logs')} onClick={() => openLogs(serviceProject)}>
          <Logs size={15} />
        </IconButton>}
        {active && <IconButton label={t('searchOutput')} onClick={() => controls.current.get(active.id)?.search()}>
          <Search size={15} />
        </IconButton>}
        {active && <OutputCopy key={active.id} read={() => controls.current.get(active.id)?.text()} />}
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
      <TerminalPanes sessions={sessions} projects={registered} panes={panes} selected={selected}
        focusRequest={focus && resolveTerminals({ selected: focus.id }, sessions).selected === selected ? focus : undefined}
        floating={floating} controls={controls} layout={layout} resize={resize} busy={busy} activate={activate} splitTerminal={splitTerminal} detach={detach} remove={remove}
        start={p => void run({ action: 'start', project: p.id, version: p.version })} />
    </div>,
    logs: logs.content,
  };
}
