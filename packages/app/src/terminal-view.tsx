import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { connectStream, type StreamWrite } from '@twist/client';
import { terminalCommands, terminalDirectories, terminalScrollback } from '@twist/core';
import { useLocale } from '@twist/i18n';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { IconButton } from '@twist/ui';
import { TerminalHistory } from './terminal-history';
import { useTerminalPicker } from './terminal-picker';
import { useTerminalMenu } from './terminal-menu';
import { terminalLinks } from './terminal-links';
import { TerminalNavigation } from './terminal-paths';
import { animatePrompt, terminalText, findOutput } from './terminal-output';
import type { TerminalPosition } from '@twist/types';
import type { TerminalControls } from './terminal-panes';
import '@xterm/xterm/css/xterm.css';

// Move the current logical line to the top before erasing local scrollback.
export function clearViewport(terminal: Terminal) {
  const buffer = terminal.buffer.active;
  if (buffer.type !== 'normal') return;
  const { cursorX, cursorY, baseY } = buffer;
  let first = cursorY;
  while (first > 0 && buffer.getLine(baseY + first)?.isWrapped) first--;
  terminal.clearSelection();
  terminal.scrollToBottom();
  const move = first ? '\x1b[' + terminal.rows + ';1H' + '\n'.repeat(first) +
    '\x1b[' + (cursorY - first + 1) + ';' + (cursorX + 1) + 'H' : '';
  terminal.write(move + '\x1b[3J');
}

export default function TerminalView({ positions, session, exited, floating, selected, controls, onFocus, focusRequest }: {
  positions: Map<string, TerminalPosition>;
  focusRequest?: { id: string; complete(): void };
  session: string; exited: boolean; floating: boolean; selected: boolean; controls: React.RefObject<TerminalControls>; onFocus: () => void;
}) {
  const { t } = useLocale();
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('connecting');
  const [query, setQuery] = useState(positions.get(session)?.query);
  const position = useRef<TerminalPosition>({ session });
  const search = useRef<HTMLInputElement>(null);
  const screen = useRef<Terminal>(undefined);
  const menu = useTerminalMenu(screen, session, controls, selected, floating, exited, onFocus);
  const { canPaste, history, showHistory } = menu;
  const { choose, picker } = useTerminalPicker();
  const wasReading = useRef(false);
  useEffect(() => {
    if (wasReading.current && !history && selected && !floating) screen.current?.focus();
    wasReading.current = !!history;
  }, [history, selected, floating]);
  const [match, setMatch] = useState({ index: 0, count: 0 });
  function find(value: string, index = 0) {
    setQuery(value);
    const count = screen.current ? findOutput(screen.current, value, index) : 0;
    const current = index < 0 ? Math.max(0, count - 1) : index >= count ? 0 : index;
    position.current.query = value;
    position.current.index = current;
    setMatch({ index: current, count });
  }
  function closeSearch() {
    position.current.query = position.current.index = undefined;
    setQuery(undefined);
    screen.current?.clearSelection();
    controls.current.get(session)?.focus();
  }
  const isSelected = useEffectEvent(() => selected);
  const hasExited = useEffectEvent(() => exited);
  const isFloating = useEffectEvent(() => floating);
  const workspace = useContext(TerminalNavigation)!;
  const current = useEffectEvent(() => workspace);
  const fitPanel = useRef<() => void>(undefined);
  useEffect(() => {
    if (!floating) fitPanel.current?.();
  }, [floating]);
  useEffect(() => {
    const saved = position.current = positions.get(session) ?? { session };
    positions.set(session, saved);
    setQuery(saved.query);
    setMatch({ index: 0, count: 0 });
    const host = container.current!;
    const fit = new FitAddon();
    const terminal = new Terminal({
      cursorBlink: !hasExited(), disableStdin: hasExited(), fontFamily: 'ui-monospace, monospace', fontSize: 13, scrollback: terminalScrollback,
      allowProposedApi: false, allowTransparency: false,
      theme: { background: '#0d1015', foreground: '#e8edf4', cursor: '#6de3c3', selectionBackground: '#395571' },
    });
    terminal.loadAddon(fit);
    screen.current = terminal;
    terminal.open(host);
    const directories = terminalDirectories(terminal);
    const commands = menu.commands.current = terminalCommands(terminal);
    const removeLinks = terminalLinks(terminal, directories.at, current, choose);
    const prompt = animatePrompt(terminal);
    if (isSelected() && !isFloating() && (document.activeElement === document.body ||
      document.activeElement?.closest('.terminal-workspace, .console-tools'))) terminal.focus();
    let send: StreamWrite | undefined;
    let last = '';
    let ready = false;
    let ended = false;
    let restoring = true;
    const scroll = terminal.onScroll(() => {
      const buffer = terminal.buffer.active;
      if (!restoring && buffer.type === 'normal') saved.top = buffer.viewportY < buffer.baseY ? buffer.viewportY : undefined;
    });
    let disposed = false;
    canPaste.current = () => ready && !!send && !ended && !disposed;
    function measure() {
      if (isFloating() || !send || !host.clientHeight || !host.clientWidth) return;
      const size = fit.proposeDimensions();
      if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) return;
      const cols = Math.min(size.cols, 600), rows = Math.min(size.rows, 300);
      if (ended || hasExited()) {
        if (ready && (cols !== terminal.cols || rows !== terminal.rows)) terminal.resize(cols, rows);
        return;
      }
      const signature = cols + ',' + rows;
      if (signature === last) return;
      last = signature;
      send(['resize', cols, rows]);
    }
    fitPanel.current = measure;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    const stop = connectStream({ kind: 'terminal', session }, (frame, transmit) => {
      if (frame.type === 'exit') {
        ended = true;
        terminal.options.disableStdin = true;
        terminal.options.cursorBlink = false;
        ready = false;
        terminal.write('\x1b[?25l', () => {
          if (disposed) return;
          ready = true;
          measure();
        });
      } else if (frame.type === 'screen') {
        restoring = true;
        ready = false;
        showHistory(undefined);
        commands.clear();
        terminal.reset();
        terminal.resize(frame.cols, frame.rows);
        send = transmit;
        last = '';
        terminal.write(frame.text, () => {
          if (disposed || send !== transmit) return;
          directories.restore(frame.directories);
          for (const item of frame.commands ?? []) commands.add(item);
          if (saved.query !== undefined) find(saved.query, saved.index);
          if (saved.top !== undefined && terminal.buffer.active.type === 'normal') terminal.scrollToLine(saved.top);
          restoring = false;
          if (ended) return;
          ready = true;
          measure();
        });
      } else if (frame.type === 'resize') {
        // Apply the new geometry after all output sent at the previous size.
        terminal.write('', () => {
          if (!disposed && send === transmit) terminal.resize(frame.cols, frame.rows);
        });
      } else if (frame.type === 'output') terminal.write(frame.text, () => {
        if (!disposed && send === transmit && frame.directories) {
          for (const [offset, path] of frame.directories) directories.add(directories.cursor() + offset, path);
        }
        if (!disposed && send === transmit && frame.commands) {
          for (const item of frame.commands) commands.add(item, directories.cursor());
        }
        transmit(['ack', frame.text.length]);
      });
    }, value => {
      if (value !== 'connected') { ready = false; send = undefined; }
      setStatus(value);
    });
    controls.current.set(session, {
      clear(include) {
        if (!ready || disposed || terminal.buffer.active.type !== 'normal') return;
        showHistory(undefined);
        commands.clear();
        clearViewport(terminal);
        if (!hasExited() && !ended) send?.(include ? ['clear', include] : ['clear']);
      },
      focus() { if (!disposed && !isFloating()) terminal.focus(); },
      search() { showHistory(undefined); saved.query ??= ''; setQuery(saved.query); search.current?.select(); },
      text() { return terminalText(terminal); },
    });
    function write(data: string) {
      if (ended || disposed || !ready || !send || hasExited() || !isSelected() || isFloating() ||
        !document.hasFocus() || !host.contains(document.activeElement)) return;
      // Keep even escaped paste frames below the WebSocket message limit.
      for (let from = 0; from < data.length;) {
        let end = Math.min(data.length, from + 8192);
        if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1]!)) end--;
        send(['input', data.slice(from, end)]);
        from = end;
      }
    }
    const input = terminal.onData(write);
    terminal.attachCustomKeyEventHandler(event => {
      if (event.type === 'keydown' && event.key.toLowerCase() === 'f' && !event.isComposing &&
        !event.altKey && (event.metaKey || event.ctrlKey && event.shiftKey)) {
        event.preventDefault();
        controls.current.get(session)?.search();
        return false;
      }
      if (event.type !== 'keydown' || !event.ctrlKey || event.altKey || event.metaKey ||
        event.shiftKey || event.key.toLowerCase() !== 'c') return true;
      if (event.isComposing || event.keyCode === 229) return false;
      // Leave native copy shortcuts to the platform. macOS copies with Command+C.
      if (navigator.platform.startsWith('Mac') || !terminal.hasSelection()) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) write('\x03');
      }
      return false;
    });
    return () => {
      disposed = true;
      canPaste.current = undefined;
      screen.current = undefined;
      controls.current.delete(session);
      fitPanel.current = undefined;
      stop();
      observer.disconnect();
      scroll.dispose();
      input.dispose();
      prompt?.disconnect();
      removeLinks();
      terminal.dispose();
    };
  }, [session, controls, positions]);
  useEffect(() => {
    if (!focusRequest) return;
    focusRequest.complete();
    if (!floating && !document.querySelector('[role="dialog"]') && !document.activeElement?.closest('.terminal-find')) {
      controls.current.get(session)?.focus();
    }
  }, [focusRequest, session, controls]);
  return <div className="shell-body" onFocus={onFocus}>
    <div ref={container} inert={!!history} className="shell-screen" {...menu.handlers} />
    {picker}
    {menu.popup}
    {history && <TerminalHistory view={history} close={() => showHistory(undefined)} />}
    {!history && query !== undefined && <div className="terminal-find find-tools console-tools">
      <label><input type="search" autoFocus={selected && !floating} ref={search} aria-label={t('searchOutput')} placeholder={t('searchOutput')}
        value={query} onChange={event => find(event.target.value)} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') { event.preventDefault(); closeSearch(); }
          if (event.key === 'Enter') { event.preventDefault(); find(query, match.index + (event.shiftKey ? -1 : 1)); }
        }} />
        {query && <span role="status">{match.count ? (match.index + 1) + '/' + match.count : t('noMatches')}</span>}
      </label>
      <IconButton label={t('previousMatch')} onClick={() => find(query, match.index - 1)}><ChevronUp size={14} /></IconButton>
      <IconButton label={t('nextMatch')} onClick={() => find(query, match.index + 1)}><ChevronDown size={14} /></IconButton>
      <IconButton label={t('close')} onClick={closeSearch}><X size={14} /></IconButton>
    </div>}
    {status !== 'connected' && <span role="status" className="shell-status">{t(status)}</span>}
  </div>;
}
