// Run pnpm dev:desktop after pnpm dev, or pnpm start:desktop after pnpm build.
import { app, BrowserWindow, dialog, session } from 'electron';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { panelGap, routes, serviceOrigin, webOrigin } from '@twist/core';
import zh from '../../../packages/i18n/src/zh.json';
import en from '../../../packages/i18n/src/en.json';

const origin = !app.isPackaged && process.argv.includes('--dev') ? webOrigin : serviceOrigin;
let opening = false;

async function startPackagedService() {
  const runtime = join(process.resourcesPath, 'runtime');
  const bin = join(runtime, 'bin');
  const cli = join(runtime, 'apps', 'server', 'dist', 'cli.js');
  // Finder launches do not inherit a shell's search path.
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  env.PATH = [bin, env.PATH, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':');
  const { stdout } = await promisify(execFile)(join(bin, 'node'), [cli, 'start'], { cwd: runtime, env, timeout: 20000 });
  if (stdout.trim() === 'update-pending') {
    const languages = new Map([['zh', zh], ['en', en]]);
    const labels = languages.get(new Intl.Locale(app.getLocale()).language);
    const t = (key: 'local' | 'restart' | 'busy') => labels?.[key] ?? key;
    await dialog.showMessageBox({
      type: 'info', message: t('local') + ' · ' + t('restart'), detail: t('busy'),
    });
    return false;
  }
  return true;
}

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
    const currentBuild = !app.isPackaged || await startPackagedService();
    const health = await fetch(origin + routes.health, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!health.ok || (await health.json()).service !== 'twist-dev') {
      throw new Error(`Unexpected local service at ${origin}`);
    }
    // An older service may still be serving a toolbar without room for the window buttons.
    const integrated = currentBuild && process.platform === 'darwin';
    const width = 1280;
    const window = new BrowserWindow({
      width,
      titleBarStyle: integrated ? 'hidden' : 'default',
      trafficLightPosition: integrated ? { x: panelGap(width), y: 17 } : undefined,
      height: 820,
      minWidth: 360,
      minHeight: 520,
      show: false,
      backgroundColor: '#0d1015',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    if (integrated) {
      function alignButtons() {
        if (!window.isFullScreen()) window.setWindowButtonPosition({ x: panelGap(window.getContentBounds().width), y: 17 });
      }
      window.on('resize', alignButtons);
      window.on('leave-full-screen', alignButtons);
      alignButtons();
    }
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    await window.loadURL(origin);
    window.show();
  } catch (error) {
    console.error(`Unable to open Twist Dev at ${origin}`, error);
    if (app.isPackaged) dialog.showErrorBox('Twist Dev', error instanceof Error ? error.message : String(error));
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
