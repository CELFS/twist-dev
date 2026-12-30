import { clipboard, ClipboardItem, Menu, type BrowserWindow } from 'electron';
import { commandHint, contextCommands, type ContextCommand } from '@twist/core';
import en from '../../../packages/i18n/src/en.json';
import zh from '../../../packages/i18n/src/zh.json';

const labels = new Map([['zh', zh], ['en', en]]);
export function enableEditMenu(window: BrowserWindow, origin: string) {
  const contents = window.webContents;
  contents.ipc.handle('copy-note-image', (event, data: unknown) => {
    const frame = event.senderFrame;
    if (!frame || frame !== contents.mainFrame || new URL(frame.url).origin !== origin || !window.isFocused() ||
      !(data instanceof Uint8Array) || data.length < 24 || data.length > 8 * 1024 * 1024) throw new Error('copyFailed');
    const png = Buffer.from(data);
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    if (png.toString('hex', 0, 8) !== '89504e470d0a1a0a' || png.toString('ascii', 12, 16) !== 'IHDR' ||
      !width || !height || Math.max(width, height) > 8192 || width * height > 16777216) throw new Error('copyFailed');
    return clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
  });
  let active: Menu | undefined;
  contents.ipc.handle('edit-menu', (event, kind, language, enabled, x, y) => {
    const frame = event.senderFrame;
    const text = labels.get(language);
    if (active || !frame || frame !== contents.mainFrame || new URL(frame.url).origin !== origin || !window.isFocused() ||
      !text || (kind !== 'text' && kind !== 'terminal' && kind !== 'record') || !Array.isArray(enabled) || enabled.length > (kind === 'terminal' ? contextCommands.terminal : contextCommands.text).length ||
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
