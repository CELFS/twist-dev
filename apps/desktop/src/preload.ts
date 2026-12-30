import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { UpdateBridge, UpdateStatus } from '@twist/core';
import './fullscreen';

if (process.isMainFrame) {
  // Only the files of the current native drop can be consumed, once, during dispatch.
  let drop: DragEvent | undefined;
  window.addEventListener('drop', event => {
    if (!event.isTrusted || !event.dataTransfer?.files.length) return;
    drop = event;
    setTimeout(() => { if (drop === event) drop = undefined; }, 0);
  }, true);
  function takePaths() {
    const event = drop;
    drop = undefined;
    if (!event?.eventPhase || !event.dataTransfer || event.dataTransfer.files.length > 32) return null;
    return Array.from(event.dataTransfer.files, file => webUtils.getPathForFile(file));
  }
  contextBridge.exposeInMainWorld('twistProjectDrop', {
    take() {
      const paths = takePaths();
      return paths && ipcRenderer.invoke('project-drop', paths);
    },
  });
  contextBridge.exposeInMainWorld('twistTerminalDrop', () => {
    if (drop?.target instanceof Element && drop.target.closest('.shell-screen')) return takePaths();
    return null;
  });
  if (process.platform === 'darwin') {
    contextBridge.exposeInMainWorld('twistProjectAccess', (action: 'settings' | 'request') => {
      if (!navigator.userActivation.isActive) throw new Error('projectAccessDenied');
      return ipcRenderer.invoke('project-access', action, document.documentElement.lang);
    });
  }
  contextBridge.exposeInMainWorld('twistUsage', (pid: number) => ipcRenderer.invoke('tool-usage', pid));
  contextBridge.exposeInMainWorld('twistAbout', () => {
    if (navigator.userActivation.isActive) ipcRenderer.send('show-about');
  });
  // Acknowledge after earlier input and draft-state IPC have reached the main process.
  ipcRenderer.on('close-check', (_, attempt) => ipcRenderer.send('close-checked', attempt));
  const updates: UpdateBridge = {
    guard: (language, state) => ipcRenderer.send('restart-state', language, state),
    locate(callback) {
      const receive = (_event: Electron.IpcRendererEvent, session?: string) => callback(session);
      ipcRenderer.on('locate-work', receive);
      return () => { ipcRenderer.removeListener('locate-work', receive); };
    },
    watch(callback) {
      const receive = (_event: Electron.IpcRendererEvent, status?: UpdateStatus) => callback(status);
      ipcRenderer.on('update-status', receive);
      ipcRenderer.send('update-state');
      return () => { ipcRenderer.removeListener('update-status', receive); };
    },
    download: version => { if (navigator.userActivation.isActive) ipcRenderer.send('update-download', version); },
    install: () => { if (navigator.userActivation.isActive) ipcRenderer.send('update-install'); },
  };
  contextBridge.exposeInMainWorld('twistUpdate', updates);
}
