import { contextBridge, ipcRenderer } from 'electron';

// Also used alone in unpackaged windows, without exposing the packaged app bridges.
if (process.isMainFrame) {
  // Only a modified left click inside a terminal can grant one open during dispatch.
  let terminalClick: MouseEvent | undefined;
  window.addEventListener('click', event => {
    if (!event.isTrusted || event.button !== 0 || event.shiftKey || event.altKey ||
      !(navigator.platform.startsWith('Mac') ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) ||
      !(event.target instanceof Element && event.target.closest('.shell-screen .xterm'))) return;
    terminalClick = event;
    setTimeout(() => { if (terminalClick === event) terminalClick = undefined; }, 0);
  }, true);
  contextBridge.exposeInMainWorld('twistTerminalLink', (href: string, foreground: boolean) => {
    const event = terminalClick;
    terminalClick = undefined;
    if (event?.eventPhase && navigator.userActivation.isActive) ipcRenderer.send('open-terminal-link', href, foreground);
  });
  document.addEventListener('click', event => {
    if (!event.isTrusted || !navigator.userActivation.isActive || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('.markdown-view a[target="_blank"][href], .update-card a[href="https://github.com/CELFS/twist-dev"]');
    if (!link) return;
    event.preventDefault();
    ipcRenderer.send('open-markdown-link', link.href);
  });
  contextBridge.exposeInMainWorld('twistCopyNoteImage', (png: Uint8Array) => {
    if (!navigator.userActivation.isActive) throw new Error('copyFailed');
    return ipcRenderer.invoke('copy-note-image', png);
  });
  contextBridge.exposeInMainWorld('twistEditMenu', async (kind: string, enabled: string[], x: number, y: number) => {
    const target = document.activeElement;
    const cancel = () => ipcRenderer.send('dismiss-edit-menu');
    target?.addEventListener('blur', cancel);
    try {
      return await ipcRenderer.invoke('edit-menu', kind, document.documentElement.lang, enabled, x, y);
    } finally {
      target?.removeEventListener('blur', cancel);
    }
  });
  let fullscreen = false;
  const apply = () => document.documentElement?.toggleAttribute('data-native-fullscreen', fullscreen);
  ipcRenderer.on('native-fullscreen', (_, active) => {
    fullscreen = active === true;
    apply();
  });
  document.addEventListener('DOMContentLoaded', apply, { once: true });
}
