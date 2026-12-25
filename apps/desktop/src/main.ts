// Run pnpm dev:desktop after pnpm dev, or pnpm start:desktop against pnpm start.
import { app, BrowserWindow, session } from 'electron';
import { routes, serviceOrigin, webOrigin } from '@twist/core';

const origin = process.argv.includes('--dev') ? webOrigin : serviceOrigin;
let opening = false;

async function openWorkbench() {
  const current = BrowserWindow.getAllWindows()[0];
  if (current) {
    if (current.isMinimized()) current.restore();
    current.focus();
    return;
  }
  if (opening) return;
  opening = true;
  try {
    const health = await fetch(origin + routes.health, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!health.ok || (await health.json()).service !== 'twist-dev') {
      throw new Error(`Unexpected local service at ${origin}`);
    }
    const window = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 760,
      minHeight: 520,
      show: false,
      backgroundColor: '#0d1015',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    await window.loadURL(origin);
    window.show();
  } catch (error) {
    console.error(`Unable to open Twist Dev at ${origin}`, error);
    app.exit(1);
  } finally {
    opening = false;
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, grant) => grant(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    app.on('activate', openWorkbench);
    app.on('second-instance', openWorkbench);
    return openWorkbench();
  });
  app.on('window-all-closed', () => app.quit());
}
