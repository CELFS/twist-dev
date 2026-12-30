import { useContext, useLayoutEffect, useRef, useState } from 'react';
import type { Terminal } from '@xterm/xterm';
import { acceptsPaths, droppedPaths } from './terminal-drop';
import { TerminalNavigation } from './terminal-paths';
import { commandActions, type HistoryView } from './terminal-history';
import { contextCommands, type terminalCommands } from '@twist/core';
import { useLocale } from '@twist/i18n';
import { Modal } from '@twist/ui';
import { CommandWorkspace, copyText, menuAnchor, menuKey, useContextMenu } from './context-menu';
import type { TerminalControls } from './terminal-panes';

export function useTerminalMenu(screen: React.RefObject<Terminal | undefined>, session: string,
  controls: React.RefObject<TerminalControls>, selected: boolean, floating: boolean, exited: boolean,
  onFocus: () => void) {
  const { t } = useLocale();
  const { notify } = useContext(CommandWorkspace)!;
  const workspace = useContext(TerminalNavigation)!;
  const commands = useRef<ReturnType<typeof terminalCommands>>(undefined);
  const [history, showHistory] = useState<HistoryView>();
  const menu = useContextMenu<ReturnType<typeof actions>>('terminal');
  const composing = useRef(false);
  const canPaste = useRef<() => boolean>(undefined);
  const request = useRef(0);
  const [pending, ask] = useState<string>();
  const [drop, setDrop] = useState<{ terminal: Terminal; text: string }>();
  const confirmed = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!selected || floating || exited) ask(undefined);
    return () => { request.current++; };
  }, [session, selected, floating, exited]);

  function writable(terminal: Terminal) {
    return canPaste.current?.() && screen.current === terminal && !exited && !floating && !composing.current &&
      document.hasFocus() && document.activeElement === terminal.textarea;
  }
  // The dialog traps focus. Restore the original terminal only after the dialog has unmounted.
  useLayoutEffect(() => {
    const text = confirmed.current;
    confirmed.current = undefined;
    const terminal = screen.current;
    if (!text || !terminal || !selected || floating || exited) return;
    terminal.focus();
    if (writable(terminal)) terminal.paste(text);
  }, [pending]);
  function paste(terminal: Terminal, text: string) {
    if (!text || !writable(terminal)) return;
    if (/[\r\n]/.test(text) && (!terminal.modes.bracketedPasteMode || text.includes('\x1b'))) ask(text);
    else terminal.paste(text);
  }
  // Selecting the destination pane and restoring its editor focus precede the paste.
  useLayoutEffect(() => {
    if (!drop) return;
    setDrop(undefined);
    if (!selected || exited || floating || history || drop.terminal !== screen.current) return;
    drop.terminal.focus();
    paste(drop.terminal, drop.text);
  }, [drop]);
  async function read() {
    const terminal = screen.current;
    if (!terminal || !writable(terminal)) return;
    const id = ++request.current;
    try {
      const text = await navigator.clipboard.readText();
      if (request.current === id) paste(terminal, text);
    } catch { if (request.current === id) notify('contextPasteFailed', ''); }
  }
  function actions(selection: string, terminal: Terminal, y?: number) {
    return {
      ...commandActions(terminal, commands.current!, y, text => copyText(text, notify), showHistory),
      contextCopy: !!selection && (() => copyText(selection, notify)),
      contextPaste: !!canPaste.current?.() && !exited && !floating && read,
      editorSelectAll: () => screen.current?.selectAll(),
      searchOutput: () => controls.current.get(session)?.search(),
      clearScreen: () => controls.current.get(session)?.clear(),
    };
  }
  async function open(event: React.KeyboardEvent | React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    const terminal = screen.current;
    if (!terminal?.textarea || composing.current || floating) return;
    const selection = terminal.getSelection();
    terminal.focus();
    const items = actions(selection, terminal, 'clientY' in event && event.clientY ? event.clientY : undefined);
    if (!window.twistEditMenu) return menu.invoke(event, items, terminal.textarea);
    const { left, top } = menuAnchor(event, terminal.textarea);
    const enabled = contextCommands.terminal.filter(id => items[id]);
    const command = await window.twistEditMenu('terminal', enabled, left, top).catch(() => {
      notify('contextMenuFailed', '');
    });
    if (terminal !== screen.current || terminal.textarea !== document.activeElement || composing.current) return;
    const id = enabled.find(id => command === id && id !== 'contextPaste');
    const run = id && items[id];
    if (run) run();
  }
  return {
    canPaste, commands, history, showHistory,
    handlers: {
      onDragOverCapture(event: React.DragEvent) {
        if (!acceptsPaths(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'copy';
      },
      onDropCapture(event: React.DragEvent) {
        if (!acceptsPaths(event)) return;
        event.preventDefault();
        event.stopPropagation();
        const terminal = screen.current;
        if (!terminal || floating || exited || history || composing.current || !canPaste.current?.()) return;
        const text = droppedPaths(event, workspace);
        if (!text) return notify(window.twistTerminalDrop ? 'invalidDrop' : 'terminalDropTree', '');
        onFocus();
        setDrop({ terminal, text });
      },
      onCompositionStartCapture() { composing.current = true; },
      onCompositionEndCapture() { composing.current = false; },
      onBlur() { request.current++; },
      onMouseDownCapture(event: React.MouseEvent) {
        if (event.button === 2 || event.ctrlKey && navigator.platform.startsWith('Mac')) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      onKeyDownCapture(event: React.KeyboardEvent) { if (menuKey(event)) void open(event); },
      onContextMenuCapture: open,
      onPasteCapture(event: React.ClipboardEvent) {
        // Use xterm's paste path exactly once, including its newline and bracket handling.
        event.preventDefault();
        event.stopPropagation();
        if (screen.current) paste(screen.current, event.clipboardData.getData('text/plain'));
      },
    },
    popup: <>
      {menu.popup(items => items)}
      {pending && <Modal title={t('contextPaste')} description={t('contextMultiline')}
        closeLabel={t('close')} onDismiss={() => ask(undefined)}>
        <div className="flex justify-end gap-2">
          <button type="button" className="action" autoFocus onClick={() => ask(undefined)}>{t('cancel')}</button>
          <button type="button" className="action primary" onClick={() => {
            confirmed.current = pending;
            ask(undefined);
          }}>{t('contextPaste')}</button>
        </div>
      </Modal>}
    </>,
  };
}
