import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTerminalDrag } from './terminal-drag';
import { Columns2, Ungroup, Terminal, Trash2, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Project, TerminalLayout, TerminalSession, TerminalPosition } from '@twist/types';
import { IconButton, Loading, ResizeHandle } from '@twist/ui';

const TerminalView = lazy(() => import('./terminal-view'));
export type TerminalControls = Map<string, { focus(): void; clear(include?: 'input'): void; search(): void; text(): string }>;

export function TerminalPanes({ positions, sessions, projects, panes, selected, floating, layout, resize, controls,
  activate, splitTerminal, detach, remove, arrange, groups, separate, stacked: direction, start, busy, focusRequest }: {
  positions: Map<string, TerminalPosition>;
  sessions: TerminalSession[]; projects: Project[]; panes: TerminalSession[]; selected: string;
  floating: boolean; layout: TerminalLayout; resize: (change: Partial<TerminalLayout>) => void;
  controls: React.RefObject<TerminalControls>; busy: boolean;
  focusRequest?: { id: string; complete(): void };
  activate: (id: string, split?: boolean) => void; detach: (id: string) => void;
  splitTerminal?: () => void; arrange: (split: string[], stacked?: boolean) => void;
  groups: NonNullable<TerminalLayout['groups']>; separate: (id: string) => void; stacked?: boolean;
  remove: (session: TerminalSession) => void; start: (project: Project) => void;
}) {
  const { t } = useLocale();
  const bar = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const { listWidth, ratio } = layout;
  const listed = layout.listed || !selected;
  const [listPreview, setListPreview] = useState<number | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [preview, setPreview] = useState<number | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (entry.target === workspace.current) setWidth(Math.floor(width));
        else setSize({ width, height });
      }
    });
    observer.observe(host.current!);
    observer.observe(workspace.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    bar.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected, sessions.length, listed]);
  useEffect(() => {
    if (selected && !floating && !document.activeElement?.closest('.terminal-find') && (document.activeElement === document.body ||
      document.activeElement?.closest('.terminal-workspace'))) controls.current.get(selected)?.focus();
  }, [selected, panes.length, controls]);
  const stacked = direction ?? size.width < 420;
  const drag = useTerminalDrag(sessions, panes, groups, layout.order, order => resize({ order }), arrange);
  const total = Math.floor(stacked ? size.height : size.width);
  const min = Math.min(stacked ? 64 : 140, Math.floor(total / 2));
  const value = Math.max(min, Math.min(total - min, preview ?? Math.round(total * ratio)));
  const showList = listed && sessions.length > 0;
  const initial = width <= 300 ? 76 : width <= 540 ? 108 : Math.max(134, Math.min(230, Math.round(width * 0.24)));
  const listMin = 76;
  const listMax = Math.max(listMin, width - 160);
  const listSize = Math.max(listMin, Math.min(listMax, listPreview ?? listWidth ?? initial));
  useEffect(() => {
    if (!showList || listMax === listMin) setListPreview(null);
  }, [showList, listMax]);

  function sourceProject(s: TerminalSession) {
    return projects.find(p => p.id === s.project && p.path === s.path && p.state !== 'missing');
  }
  function label(s: TerminalSession) {
    const project = s.project === null ? t('standaloneTerminal') :
      projects.find(p => p.id === s.project)?.name ?? s.path.split(/[\\/]/).at(-1);
    return [s.name || project, s.install ? t('install') : s.service && !s.exit && t('service')].filter(Boolean).join(' · ');
  }
  function directory(s: TerminalSession) {
    const start = t('terminalStartPath', { path: s.path });
    return s.service || s.install ? start : [t('terminalCurrentPath', { path: s.cwd || t('terminalPathUnknown') }), start].join('\n');
  }
  function focus(id: string) {
    activate(id);
    controls.current.get(id)?.focus();
  }
  return <div className="terminal-workspace" ref={workspace}>
    <div ref={host} className="terminal-panes" {...drag.host} data-stacked={stacked || undefined}>
      {!panes.length && <p className="empty">{t(sessions.length ? 'selectTerminal' : 'noTerminal')}</p>}
      {panes.map((s, index) => {
        const source = sourceProject(s);
        const title = label(s);
        const exit = s.exit && (s.service ? t('readOnly') :
          [t('exitStatus', { code: s.exit.signal ?? s.exit.exitCode }), t('readOnly')].join(' · '));
        const launching = !exit && s.service && source?.state === 'starting' && source.port;
        return <section key={s.id} className="terminal-pane" data-active={s.id === selected || undefined}
          id={'terminal-' + s.id} style={{ flex: index === 0 && panes.length === 2 ? '0 0 ' + value + 'px' : 1 }}>
          <div className="terminal-caption">
            <button type="button" className="terminal-title" {...drag.drag(s.id, 'pane')} title={directory(s)} onClick={() => focus(s.id)}>
              #{s.number}<span className="terminal-name truncate">{title}</span>
              {!s.service && !s.install && <span className="terminal-directory truncate" dir="rtl">
                <bdi dir="ltr">{s.cwd || t('terminalPathUnknown')}</bdi>
              </span>}
            </button>
            {launching && <span className="truncate" title={t('waitingPort')}>{t('starting')} · :{launching}</span>}
            {s.install && !exit && <span className="truncate">{t('readOnly')}</span>}
            {exit && <>
              <span role="status" className="truncate" title={exit}>{exit}</span>
              <IconButton label={t('newTerminal') + ' · ' + s.path} disabled={!source || busy}
                onClick={() => { if (source) start(source); }}><Terminal size={14} /></IconButton>
            </>}
            <IconButton label={t('detachTerminal') + ' #' + s.number} onClick={() => detach(s.id)}><X size={14} /></IconButton>
          </div>
          <Suspense fallback={<Loading label={t('loading')} />}>
            <TerminalView positions={positions} key={s.service ? 'service' : 'shell'} session={s.id} exited={!!s.exit || !!s.install} floating={floating} selected={selected === s.id} controls={controls}
              focusRequest={s.id === selected ? focusRequest : undefined}
              onFocus={() => { if (s.id !== selected) activate(s.id); }} />
          </Suspense>
          {!index && panes.length === 2 && <ResizeHandle label={t('resize', { panel: t('terminal') })}
            target={'terminal-' + s.id} axis={stacked ? 'y' : 'x'} reverse={false} value={value} min={min}
            max={total - min} disabled={total <= min * 2} onPreview={setPreview} onCommit={n => resize({ ratio: n / total })} />}
        </section>;
      })}
    </div>
    {showList && <div className="session-rail" style={{ flexBasis: listSize }}>
      <ResizeHandle label={t('resize', { panel: t('terminalList') })} target="terminal-list"
        axis="x" reverse value={listSize} min={listMin} max={listMax} disabled={listMax === listMin}
        onPreview={setListPreview} onCommit={listWidth => resize({ listWidth })} />
      <div id="terminal-list" className="session-list custom-scrollbar" ref={bar}
        role="group" aria-label={t('terminalList')}>
        {drag.rows.map(s => {
          const title = label(s);
          const running = s.service && !s.exit && sourceProject(s)?.state === 'running';
          const clients = t('terminalClients', { count: s.clients });
          const row = drag.row(s.id);
          const split = selected === s.id ? splitTerminal :
            selected && !panes.some(p => p.id === s.id) ? () => activate(s.id, true) : undefined;
          return <div className="session-item" key={s.id} {...row}>
            <button type="button" className="session-select" {...drag.drag(s.id, 'list')} onClick={() => focus(s.id)} aria-pressed={selected === s.id}
              title={[[title, clients].join(' · '), directory(s)].join('\n')}>
              <span className="session-label">
                {running && <span className="size-1.5 shrink-0 rounded-full bg-[var(--accent)]" role="img" aria-label={t('running')} />}
                #{s.number}<span className="truncate">{title}</span>
              </span>
              {s.install && s.exit && <span className="muted">
                {t(s.exit.exitCode === 0 && !s.exit.signal ? 'installed' : 'installFailed')}
              </span>}
              {s.clients > 1 && <span className="accent">{clients}</span>}
            </button>
            <div className="session-actions">
              {row['data-group'] ? <IconButton label={t('separateTerminal') + ' #' + s.number}
                onClick={() => separate(s.id)}><Ungroup size={14} /></IconButton> : split && <IconButton label={t('splitTerminal') + ' #' + s.number} disabled={selected === s.id && busy}
                onClick={split}><Columns2 size={14} /></IconButton>}
              <IconButton disabled={busy || !!s.install && !s.exit} label={t(s.exit ? 'clearTerminal' : 'removeTerminal') + ' #' + s.number}
                onClick={() => remove(s)}><Trash2 size={14} /></IconButton>
            </div>
          </div>;
        })}
      </div>
    </div>}
  </div>;
}
