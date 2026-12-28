import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { connectStream, type StreamWrite } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { TerminalControls } from './terminal-panes';
import '@xterm/xterm/css/xterm.css';

// Move the prompt to the first row of the local viewport, preserving normal scrollback.
export function clearViewport(terminal: Terminal) {
  const { type, cursorX, cursorY } = terminal.buffer.active;
  if (type !== 'normal' || !cursorY) return;
  terminal.scrollToBottom();
  terminal.write('\x1b[' + terminal.rows + ';1H' + '\n'.repeat(cursorY) + '\x1b[1;' + (cursorX + 1) + 'H');
}

export default function TerminalView({ session, exited, floating, selected, controls, onFocus }: {
  session: string; exited: boolean; floating: boolean; selected: boolean; controls: React.RefObject<TerminalControls>; onFocus: () => void;
}) {
  const { t } = useLocale();
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('connecting');
  const isSelected = useEffectEvent(() => selected);
  const hasExited = useEffectEvent(() => exited);
  const isFloating = useEffectEvent(() => floating);
  const fitPanel = useRef<() => void>(undefined);
  useEffect(() => {
    if (!floating) fitPanel.current?.();
  }, [floating]);
  useEffect(() => {
    const host = container.current!;
    const fit = new FitAddon();
    const terminal = new Terminal({
      cursorBlink: true, fontFamily: 'ui-monospace, monospace', fontSize: 13, scrollback: 2000,
      allowProposedApi: false, allowTransparency: false,
      theme: { background: '#0d1015', foreground: '#e8edf4', cursor: '#6de3c3', selectionBackground: '#395571' },
    });
    terminal.loadAddon(fit);
    terminal.open(host);
    if (isSelected() && !isFloating() && (document.activeElement === document.body ||
      document.activeElement?.closest('.terminal-workspace, .console-tools'))) terminal.focus();
    let send: StreamWrite | undefined;
    let last = '';
    let ready = false;
    let ended = false;
    let disposed = false;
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
        ready = false;
        terminal.reset();
        terminal.resize(frame.cols, frame.rows);
        send = transmit;
        last = '';
        terminal.write(frame.text, () => {
          if (disposed || ended || send !== transmit) return;
          ready = true;
          measure();
        });
      } else if (frame.type === 'resize') terminal.resize(frame.cols, frame.rows);
      else if (frame.type === 'output') terminal.write(frame.text, () => transmit(['ack', frame.text.length]));
    }, value => {
      if (value !== 'connected') { ready = false; send = undefined; }
      setStatus(value);
    });
    controls.current.set(session, {
      clear() { if (ready && !disposed) clearViewport(terminal); },
      focus() { if (!disposed && !isFloating()) terminal.focus(); },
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
      controls.current.delete(session);
      fitPanel.current = undefined;
      stop();
      observer.disconnect();
      input.dispose();
      terminal.dispose();
    };
  }, [session, controls]);
  return <div className="shell-body" onFocus={onFocus}>
    <div ref={container} className="shell-screen" />
    {status !== 'connected' && <span role="status" className="shell-status">{t(status)}</span>}
  </div>;
}
