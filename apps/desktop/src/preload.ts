import { contextBridge, ipcRenderer } from 'electron';
import type { UpdateBridge, UpdateStatus } from '@twist/core';

if (process.isMainFrame) {
  const updates: UpdateBridge = {
    guard: (language, state) => ipcRenderer.send('restart-state', language, state),
    watch(callback) {
      const receive = (_event: Electron.IpcRendererEvent, status: UpdateStatus) => callback(status);
      ipcRenderer.on('update-status', receive);
      ipcRenderer.send('update-state');
      return () => { ipcRenderer.removeListener('update-status', receive); };
    },
    download: () => ipcRenderer.send('update-download'),
    install: () => ipcRenderer.send('update-install'),
  };
  contextBridge.exposeInMainWorld('twistUpdate', updates);
}
