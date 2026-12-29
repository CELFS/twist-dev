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

type Dialog = { kind: 'start'; project?: Project } | { kind: 'settings' } | { kind: 'rename'; session: TerminalSession };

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
  const groups = (layout.groups ?? []).filter(group => group.ids.every(id => sessions.some(s => s.id === id)));
  const group = groups.find(g => g.ids.includes(active?.id ?? ''));
  const pair = group?.ids ?? view?.split;
  const panes = pair ? pair.flatMap(id => sessions.filter(s => s.id === id)) : active ? [active] : [];
  const listed = layout.listed || !active;
  const service = active?.service && active.project !== null && !active.exit ? stopService(active.project, active.id) : undefined;
  const selected = active?.id ?? '';
  const inventory = state?.terminals.map(s => s.id).join(',');
  useEffect(() => {
    if (inventory === undefined) return;
    setLayout(old => ({ ...old, order: old.order?.filter(id => sessions.some(s => s.id === id)),
      groups: old.groups?.filter(g => g.ids.every(id => sessions.some(s => s.id === id))) }));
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
  const path = target?.path ?? folder?.path;
  const action = dialog?.kind === 'rename' ? 'renameTerminal' : dialog?.kind === 'settings' ? 'terminalSettings' : 'newTerminal';

  function show(next?: Dialog) {
    setError('');
    setDialog(next);
  }
  const splitTerminal = active && panes.length < 2 ? () => {
    if (busy || !folder) return;
    const target = projects.find(p => p.id === active.project && p.state !== 'missing');
    void run(active.cwd ? { action: 'split', session: active.id, cwd: active.cwd } :
      { action: 'start', project: target?.id ?? null, version: target?.version ?? folder.version }, { beside: true });
  } : undefined;
  function arrange(split: string[], stacked?: boolean) {
    const rest = groups.filter(g => !g.ids.some(id => split.includes(id)));
    if (!split.includes(selected)) {
      resize({ groups: [...rest, { ids: split, stacked }] });
      return;
    }
    resize({ groups: [...rest, { ids: split, stacked }], stacked });
    setChoices(old => ({ ...old, [owner]: { selected, split } }));
  }
  function separate(id: string) {
    resize({ groups: groups.filter(g => !g.ids.includes(id)) });
    setChoices(old => {
      const next = { ...old };
      for (const [key, entry] of Object.entries(old)) {
        if (entry.split?.includes(id)) next[Number(key)] = { selected: entry.selected };
      }
      if (pair?.includes(id)) next[owner] = { selected: id };
      return next;
    });
  }
  function detach(id: string) {
    if (pair) separate(id);
    const other = panes.find(s => s.id !== id);
    setChoices(old => ({ ...old, [owner]: { selected: other?.id ?? '' } }));
    if (!other) resize({ listed: true });
  }
  function activate(id: string, beside = false, project = sessions.find(s => s.id === id)?.project) {
    const restarting = id.startsWith('service:') && panes.find(p => p.service && p.project === project);
    const split = beside && selected && selected !== id ? [selected, id] :
      restarting ? pair?.map(key => key === restarting.id ? id : key) :
      pair?.includes(id) ? pair : groups.find(g => g.ids.includes(id))?.ids;
    if (split && beside) {
      resize({ groups: [...groups.filter(g => !g.ids.some(key => split.includes(key))), { ids: split }], stacked: undefined });
    } else if (pair && !group && !pair.includes(id) && !restarting) {
      resize({ groups: [...groups, { ids: pair, stacked: layout.stacked }] });
    }
    setChoices(old => {
      const next = { ...old, [owner]: { selected: id, split } };
      if (beside && split) {
        for (const [key, entry] of Object.entries(old)) {
          if (Number(key) !== owner && entry.split?.some(item => split.includes(item))) {
            next[Number(key)] = { selected: entry.selected };
          }
        }
      }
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
      void run({ action: 'start', project: project.id, version: project.version }, { onError() {
        setPanel('terminal');
        reveal();
      } });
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
  async function run(request: ConsoleAction, options?: { beside?: boolean; onError?: () => void }) {
    if (sending.current || !state) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await consoleAction(request);
      if ((request.action === 'start' || request.action === 'split') && result.session) {
        activate(result.session, options?.beside, request.action === 'split' ? active?.project : request.project);
        show();
      } else if (request.action === 'removeTerminal' || request.action === 'rename') {
        if (request.action === 'removeTerminal' && result.confirm) {
          await consoleAction({ ...request, mode: result.confirm === 'checked' ? 'checked' : undefined });
        }
        show();
      }
    } catch (err) {
      setError((err as Error).message);
      options?.onError?.();
    } finally { sending.current = false; setBusy(false); }
  }

  const inspected = dialog?.kind === 'rename' ? sessions.find(s => s.id === dialog.session.id) ?? dialog.session : undefined;
  const modal = dialog && <Modal title={t(action)} closeLabel={t('close')} onDismiss={() => { if (!busy) show(); }}
    description={t(dialog.kind === 'rename' ? 'terminalName' : dialog.kind === 'settings' ? 'terminalDirectoryHint' : 'terminalHint')}>
    <div className="confirm-action">
      {dialog.kind === 'start' && <SelectMenu label={t('directory')} disabled={busy || !state}
        options={[{ value: 'home', label: t('standaloneTerminal') }, ...projects.filter(p => p.state !== 'missing')
          .map(p => ({ value: String(p.id), label: [p.name, p.branch].filter(Boolean).join(' · ') }))]}
        value={target ? String(target.id) : 'home'} onChange={id => {
          show({ kind: 'start', project: projects.find(p => String(p.id) === id) });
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
      {dialog.kind !== 'rename' && !target && <div className="flex flex-wrap gap-2">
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
      const target = terminalLayout(view?.terminalLayout ?? initial.layout);
      setLayout(old => ({ ...target, groups: old.groups, order: old.order }));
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
        arrange={arrange} separate={separate} groups={groups} stacked={group ? group.stacked : layout.stacked}
        start={p => void run({ action: 'start', project: p.id, version: p.version })} />
    </div>,
    logs: logs.content,
  };
}
