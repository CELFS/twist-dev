import { useRef } from 'react';
import type { ContextCommand } from '@twist/core';
import { menuAnchor, menuKey } from './context-menu';
import type { Notify } from './project-notices';

declare global {
  interface Window {
    twistEditMenu?: (kind: 'text' | 'terminal' | 'record', enabled: ContextCommand[], x: number, y: number) => Promise<ContextCommand | undefined>;
  }
}

export const editHistories = new WeakMap<Element, {
  canUndo(): boolean; canRedo(): boolean; undo(): void; redo(): void;
}>();

export function useTextMenu(notify: Notify) {
  const composing = useRef<EventTarget | null>(null);
  function field(event: React.SyntheticEvent) {
    const node = event.target;
    if (node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement &&
      ['search', 'text', 'url', 'tel', 'number', 'email'].includes(node.type)) {
      if (!node.closest('.monaco-host, .monaco-editor, .shell-screen')) return node;
    }
  }
  async function open(event: React.MouseEvent | React.KeyboardEvent) {
    const input = field(event);
    if (!input || event.defaultPrevented) return;
    if (composing.current) {
      event.preventDefault();
      return;
    }
    // Browsers provide the edit menu, including native image paste and spell checking.
    if (!window.twistEditMenu) {
      // Chromium on macOS may select the word under the pointer after contextmenu.
      const { selectionStart, selectionEnd, selectionDirection, value } = input;
      if (event.type === 'contextmenu' && selectionStart !== selectionEnd && document.activeElement === input) {
        window.setTimeout(() => {
          if (!composing.current && document.activeElement === input && input.value === value) {
            input.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
          }
        }, 0);
      }
      return;
    }
    event.preventDefault();
    if (input.matches(':disabled')) return;
    input.focus({ preventScroll: true });
    if (document.activeElement !== input) return;
    const { left, top } = menuAnchor(event, input);
    const writable = !input.readOnly;
    const history = editHistories.get(input.closest('fieldset') ?? input);
    const selected = input.selectionStart !== input.selectionEnd;
    const enabled: ContextCommand[] = [];
    if (selected || input.selectionStart === null && document.queryCommandEnabled('copy')) {
      enabled.push('contextCopy');
      if (writable) enabled.push('contextCut');
    }
    if (input.value) enabled.push('editorSelectAll');
    if (writable) {
      enabled.push('contextPaste');
      if (history ? history.canUndo() : document.queryCommandEnabled('undo')) enabled.push('editorUndo');
      if (history ? history.canRedo() : document.queryCommandEnabled('redo')) enabled.push('editorRedo');
    }
    try {
      const command = await window.twistEditMenu(history ? 'record' : 'text', enabled, left, top);
      if (history && input.isConnected && document.activeElement === input) {
        if (command === 'editorUndo') history.undo();
        if (command === 'editorRedo') history.redo();
      }
    }
    catch { notify('contextMenuFailed', ''); }
  }
  return {
    onCompositionStartCapture(event: React.CompositionEvent) { if (field(event)) composing.current = event.target; },
    onCompositionEndCapture() { composing.current = null; },
    onBlurCapture(event: React.FocusEvent) { if (event.target === composing.current) composing.current = null; },
    onMouseDownCapture(event: React.MouseEvent) {
      if (event.button !== 2 && !(event.ctrlKey && navigator.platform.startsWith('Mac'))) return;
      const input = field(event);
      if (composing.current || input && input.selectionStart !== input.selectionEnd) event.preventDefault();
    },
    onKeyDownCapture(event: React.KeyboardEvent) { if (menuKey(event)) void open(event); },
    onContextMenuCapture: open,
  };
}
