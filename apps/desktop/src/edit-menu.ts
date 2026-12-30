import { Menu, type BrowserWindow } from 'electron';
import { commandHint, contextCommands, type ContextCommand } from '@twist/core';
import en from '../../../packages/i18n/src/en.json';
import zh from '../../../packages/i18n/src/zh.json';

const labels = new Map([['zh', zh], ['en', en]]);
export function enableEditMenu(window: BrowserWindow, origin: string) {
  const contents = window.webContents;
  let active: Menu | undefined;
  contents.ipc.handle('edit-menu', (event, kind, language, enabled, x, y) => {
    const frame = event.senderFrame;
    const text = labels.get(language);
    if (active || !frame || frame !== contents.mainFrame || new URL(frame.url).origin !== origin || !window.isFocused() ||
      !text || (kind !== 'text' && kind !== 'terminal' && kind !== 'record') || !Array.isArray(enabled) || enabled.length > contextCommands.text.length ||
      !Number.isFinite(x) || !Number.isFinite(y)) return;
    const commands = kind === 'terminal' ? contextCommands.terminal : contextCommands.text;
    return new Promise<void | ContextCommand>(resolve => {
      const menu = Menu.buildFromTemplate(commands.map(command => ({
        label: text[command], enabled: enabled.includes(command),
        accelerator: commandHint(kind === 'record' ? 'text' : kind, command, process.platform === 'darwin')?.replace('⇧', 'Shift+').replace('⌘', 'Command+'),
        registerAccelerator: false,
        click: () => {
          if (active !== menu || !enabled.includes(command) || contents.isDestroyed() || frame !== contents.mainFrame || !window.isFocused()) return;
          // Only a native Paste selection can deliver the clipboard to the focused control.
          if (command === 'contextPaste') contents.paste();
          else if (kind === 'terminal' || kind === 'record' && (command === 'editorUndo' || command === 'editorRedo')) resolve(command);
          else if (command === 'contextCopy') contents.copy();
          else if (command === 'contextCut') contents.cut();
          else if (command === 'editorUndo') contents.undo();
          else if (command === 'editorRedo') contents.redo();
          else if (command === 'editorSelectAll') contents.selectAll();
        },
      })));
      active = menu;
      try {
        menu.popup({ window, x: Math.round(x), y: Math.round(y), callback: () => {
          active = undefined;
          resolve();
        } });
      } catch (error) {
        active = undefined;
        throw error;
      }
    });
  });
  contents.ipc.on('dismiss-edit-menu', event => {
    if (event.senderFrame === contents.mainFrame) active?.closePopup(window);
  });
}
