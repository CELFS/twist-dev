import { contextBridge, ipcRenderer } from 'electron';

// Also used alone in unpackaged windows, without exposing the packaged app bridges.
if (process.isMainFrame) {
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
