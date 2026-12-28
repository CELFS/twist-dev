import { ipcRenderer } from 'electron';

// Also used alone in unpackaged windows, without exposing the packaged app bridges.
if (process.isMainFrame) {
  let fullscreen = false;
  const apply = () => document.documentElement?.toggleAttribute('data-native-fullscreen', fullscreen);
  ipcRenderer.on('native-fullscreen', (_, active) => {
    fullscreen = active === true;
    apply();
  });
  document.addEventListener('DOMContentLoaded', apply, { once: true });
}
