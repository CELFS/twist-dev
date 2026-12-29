import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Eraser, History, Search } from 'lucide-react';
import { connectStream } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ConsoleFrame, LogPosition, PreviewTask, Project, TerminalSession } from '@twist/types';
import { IconButton, SelectMenu } from '@twist/ui';
import { CommandWorkspace, copyText, menuKey, useContextMenu } from './context-menu';
import { OutputCopy } from './output-copy';

type Cursor = { source: string; offset: number };
type HistoryState = Cursor & { text: string; previous?: string };
type LogFrame = Extract<ConsoleFrame, { type: 'logs' }>;
type ViewState = LogPosition & { clear?: Cursor };

export function appendFrame(old: HistoryState, frame: LogFrame): HistoryState {
  const { source, offset, text } = frame;
  const end = offset + text.length;
  const reset = frame.reset || old.source !== source || offset > old.offset;
  if (!reset && end <= old.offset) return frame.previous ? { ...old, previous: frame.previous } : old;
  const next = reset ? text : old.text + text.slice(old.offset - offset);
  return { source, offset: end, text: next.slice(-512 * 1024),
    previous: frame.previous ?? (old.source === source ? old.previous : undefined) };
}

export function visibleLog(history: HistoryState, clear?: Cursor) {
  if (clear?.source !== history.source) return history.text;
  return history.text.slice(Math.max(0, clear.offset - history.offset + history.text.length));
}

export function useLogPanel(projects: Project[], selected: number | undefined, select: (id: number) => void,
  position: React.RefObject<LogPosition | undefined>, visit: number, sessions: TerminalSession[], previews?: PreviewTask[]) {
  const { t } = useLocale();
  const [views, setViews] = useState(() => new Map<number, ViewState>());
  const cursor = useRef<Cursor | undefined>(undefined);
  const output = useRef<HTMLPreElement>(null);
  const current = projects.find(p => p.id === selected) ?? projects.find(p => p.managed) ?? projects[0];
  const tops = useRef(new Map<number, number>());
  const restored = useRef(visit);
  const incoming = restored.current !== visit ? position.current : undefined;
  useLayoutEffect(() => {
    if (restored.current === visit) return;
    restored.current = visit;
    if (incoming) {
      tops.current.set(incoming.id, incoming.top);
      setViews(old => new Map(old).set(incoming.id, incoming));
    }
  }, [visit, incoming]);
  if (!current) return { content: <p className="empty">{t('noLogs')}</p> };
  const { id } = current;
  const exit = sessions.find(s => s.service && s.project === id)?.exit;
  const preview = previews?.find(task => task.id === id);
  const task = current.state === 'installing' || current.task && ['off', 'stopped', 'failed'].includes(current.state);
  const detail = [
    t(current.state), current.task && t(current.task), preview && t(preview.error ?? preview.state),
    !task && current.port && (current.script ? current.manager + ' run ' + current.script : current.automatic && t('automatic')),
    !task && current.port && ':' + (current.url && new URL(current.url).port || current.port),
    !task && current.state !== 'external' && exit && t('exitStatus', { code: exit.signal ?? exit.exitCode }),
    current.state === 'occupied' && t('portBusy'), current.state === 'external' && t('externalLogs'),
    current.state === 'starting' && t('waitingPort'),
    current.changed && t('changedScript'), current.needsInstall && t('needsInstall'),
  ].filter(Boolean).join(' · ');
  const state: ViewState = incoming?.id === id ? incoming : views.get(id) ?? { id, query: '', follow: true, top: 0 };
  function change(patch: Partial<ViewState>) {
    if (patch.top !== undefined) tops.current.set(id, patch.top);
    setViews(old => new Map(old).set(id, { ...(old.get(id) ?? state), ...patch }));
  }
  return {
    tools: <div className="console-tools log-tools custom-scrollbar">
      <SelectMenu label={t('projects')} value={String(id)} onChange={value => select(Number(value))}
        options={projects.map(p => ({ value: String(p.id), label: [p.name, p.branch].filter(Boolean).join(' · ') }))} />
      <label><Search size={14} /><input type="search" aria-label={t('searchLogs')} placeholder={t('searchLogs')}
        value={state.query} onChange={e => change({ query: e.target.value })} /></label>
      <IconButton label={t('followLogs')} aria-pressed={state.follow} onClick={() => change({ follow: !state.follow })}>
        <ArrowDownToLine size={16} />
      </IconButton>
      {state.clear && <IconButton label={t('restoreLogs')} onClick={() => change({ clear: undefined })}>
        <History size={15} />
      </IconButton>}
      <OutputCopy key={id} read={() => {
        const selection = window.getSelection();
        const node = output.current;
        if (!node) return;
        if (selection && !selection.isCollapsed && node.parentElement?.contains(selection.anchorNode) &&
          node.parentElement.contains(selection.focusNode)) return selection.toString();
        return node.firstChild?.nodeType === Node.TEXT_NODE ? node.textContent : undefined;
      }} />
      <IconButton label={t('clearLogs')} onClick={() => change({ clear: cursor.current, top: 0 })}>
        <Eraser size={16} />
      </IconButton>
    </div>,
    content: <LogView key={visit + ':' + id} project={current} state={state} tops={tops.current} cursor={cursor} position={position}
      view={output} detail={detail} change={change} />,
  };
}

function LogView({ project, state, tops, cursor, position, change, view, detail }: {
  view: React.RefObject<HTMLPreElement | null>; detail: string;
  tops: Map<number, number>;
  project: Project; state: ViewState; position: React.RefObject<LogPosition | undefined>;
  cursor: React.RefObject<Cursor | undefined>; change: (patch: Partial<ViewState>) => void;
}) {
  const { t } = useLocale();
  const { notify } = useContext(CommandWorkspace)!;
  const menu = useContextMenu<{ node: HTMLElement; selection: string; previous: boolean }>('logs');
  const [history, setHistory] = useState<HistoryState>({ source: '', offset: 0, text: '' });
  const { id, query, follow, clear } = state;
  const restore = useRef(tops.get(id) ?? state.top);
  const [status, setStatus] = useState('connecting');
  useEffect(() => connectStream({ kind: 'logs', project: id }, frame => {
    if (frame.type === 'logs') setHistory(old => appendFrame(old, frame));
  }, setStatus), [id]);
  const text = visibleLog(history, clear);
  const keyword = query.toLocaleLowerCase();
  const output = keyword ? text.split('\n').filter(line => line.toLocaleLowerCase().includes(keyword)).join('\n') : text;
  useLayoutEffect(() => {
    cursor.current = { source: history.source, offset: history.offset };
    const node = view.current;
    if (!node) return;
    if (follow) node.scrollTop = node.scrollHeight;
    else if (restore.current && output) {
      node.scrollTop = restore.current;
      restore.current = 0;
    }
    position.current = { id, query, follow, top: node.scrollTop };
  }, [id, output, follow, query, position, cursor, history]);
  function show(event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) {
    const node = event.currentTarget;
    const range = window.getSelection();
    const selection = range && node.contains(range.anchorNode) && node.contains(range.focusNode) ? range.toString() : '';
    menu.invoke(event, { node, selection, previous: node !== view.current });
  }
  const context = {
    tabIndex: 0, onContextMenu: show,
    onKeyDown(event: React.KeyboardEvent<HTMLElement>) { if (menuKey(event)) show(event); },
    onMouseDown(event: React.MouseEvent) {
      if (event.button === 2 || event.ctrlKey && navigator.platform.startsWith('Mac')) event.preventDefault();
    },
  };
  return <div className="console-panel">
    {menu.popup(({ node, selection, previous }) => {
      const content = previous ? history.previous : output;
      return {
        contextCopy: !!content && !!selection && (() => copyText(selection, notify, id)),
        noteCopyAll: !!content && (() => copyText(content, notify, id)),
        editorSelectAll: !!content && (() => window.getSelection()?.selectAllChildren(node)),
        ...(!previous && {
          clearLogs: !!output && (() => change({ clear: cursor.current, top: 0 })),
          restoreLogs: !!clear && (() => change({ clear: undefined })),
        }),
      };
    })}
    {history.previous ? <details className="run-detail">
      <summary className="truncate cursor-pointer" title={detail}>{t('previousOutput')} · {detail}</summary>
      <pre {...context} className="custom-scrollbar">{history.previous}</pre>
    </details> : <span className="run-detail truncate" title={detail}>{detail}</span>}
    {status !== 'connected' && <span className="muted px-3 text-xs" role="status">{t(status)}</span>}
    <pre {...context} ref={view} className="log-output custom-scrollbar" onScroll={e => {
      const node = e.currentTarget;
      const top = Math.max(0, node.scrollTop);
      if (position.current) position.current.top = top;
      if (follow && node.scrollHeight - top - node.clientHeight > 4) change({ top, follow: false });
      else if (!follow) tops.set(id, top);
    }}>{output || <span className="muted">{t(keyword ? 'noLogMatches' : project.state === 'external' ? 'externalLogs' : 'noLogs')}</span>}</pre>
  </div>;
}
