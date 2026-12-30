// Run pnpm dev:desktop after pnpm dev, or pnpm start:desktop after pnpm build.
import { app, BrowserWindow, dialog, session, shell } from 'electron';
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { opendir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { panelSpacing, routes, serviceOrigin, serviceStartExit, webOrigin } from '@twist/core';
import { openTarget } from '../../../packages/platform/src/open-target.ts';
import zh from '../../../packages/i18n/src/zh.json';
import en from '../../../packages/i18n/src/en.json';
import { appMeter } from './usage';
import { enableEditMenu } from './edit-menu';
import { enableProjectDrop } from './project-drop';
import { enableUpdates } from './updates';
import { blockers, setupAbout } from './about';

const origin = !app.isPackaged && process.argv.includes('--dev') ? webOrigin : serviceOrigin;
// Resolve the version shortcut once, before another build can replace it.
const resources = realpathSync(process.resourcesPath);
const sampleUsage = appMeter(() => app.getAppMetrics());
let opening = false;

async function serviceCommand(command: 'start' | 'restart' | 'desktop-close' | 'confirm-close') {
  const runtime = join(resources, 'runtime');
  const bin = join(runtime, 'bin');
  const cli = join(runtime, 'apps', 'server', 'dist', 'cli.js');
  // Finder launches do not inherit a shell's search path.
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  const windows = process.platform === 'win32';
  if (windows) {
    // Spreading process.env into an ordinary object makes the Windows Path key case-sensitive.
    const path = process.env.PATH;
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key];
    env.PATH = [bin, path].filter(Boolean).join(';');
  } else env.PATH = [bin, env.PATH, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':');
  const { stdout } = await promisify(execFile)(join(bin, windows ? 'node.exe' : 'node'), [cli, command, '--desktop'], { cwd: runtime, env, windowsHide: windows, timeout: command === 'start' ? 20000 : 35000 });
  return stdout.trim();
}

async function startPackagedService() {
  const { build } = JSON.parse(await readFile(join(resources, 'runtime/package.json'), 'utf8'));
  if (!/^[0-9a-f]{64}$/.test(build)) throw new Error('Invalid runtime build');
  const languages = new Map([['zh', zh], ['en', en]]);
  const labels = languages.get(new Intl.Locale(app.getLocale()).language);
  const t = (key: keyof typeof en) => labels?.[key] ?? key;
  for (let attempt = 0; attempt < 2; attempt++) {
    let reason: keyof typeof en = 'consoleFailed';
    try {
      const result = await serviceCommand('start');
      const health = await fetch(serviceOrigin + routes.health, { redirect: 'error', signal: AbortSignal.timeout(5000) });
      reason = 'updatePort';
      const info = health.ok && await health.json();
      if (info?.service === 'twist-dev') {
        if (result !== 'update-pending' && info.build === build) return build as string;
        reason = Object.hasOwn(blockers, info.blocker) ? blockers[info.blocker as keyof typeof blockers] : 'updateMismatch';
      }
    } catch (error) {
      // An independent listener or a racing launcher must never be treated as our own service.
      const code = error instanceof Error && 'code' in error ? error.code : undefined;
      if (code === serviceStartExit.portInUse) reason = 'updatePort';
      if (code === serviceStartExit.exitedEarly) reason = 'previewExited';
      if (code === serviceStartExit.timeout || error instanceof Error &&
        (error.name === 'TimeoutError' || ('killed' in error && error.killed))) reason = 'startupTimeout';
    }
    const retry = attempt === 0 && reason !== 'previewExited';
    const { response } = await dialog.showMessageBox({
      type: 'warning', message: t('local') + ' · ' + t('restart'), detail: t(reason),
      buttons: retry ? [t('updateRetry'), t('close')] : [t('close')],
      defaultId: retry ? 1 : 0, cancelId: retry ? 1 : 0,
    });
    if (!retry || response !== 0) return;
  }
}

function enableProjectAccess(window: BrowserWindow) {
  let busy = false;
  const languages = new Map([['zh', zh], ['en', en]]);
  window.webContents.ipc.handle('project-access', async (event, action, language) => {
    const labels = languages.get(language);
    const trusted = () => !window.isDestroyed() && event.senderFrame === window.webContents.mainFrame &&
      new URL(window.webContents.mainFrame.url).origin === origin;
    if (!trusted() || !window.isFocused() || !labels || busy) return 'failed';
    busy = true;
    try {
      if (action === 'settings') {
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders');
        return 'opened';
      }
      if (action !== 'request') return 'failed';
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', message: labels.desktopAccessConfirm, detail: labels.desktopAccessDetail,
        buttons: [labels.cancel, labels.desktopAccessRequest], cancelId: 0, defaultId: 0,
      });
      if (response !== 1 || !trusted()) return 'cancelled';
      // Only reset this app's Desktop decision. The OS owns the next permission prompt.
      await promisify(execFile)('/usr/bin/tccutil', ['reset', 'SystemPolicyDesktopFolder', 'dev.twist.desktop']);
      const directory = await opendir(app.getPath('desktop'));
      try { await directory.read(); } finally { await directory.close(); }
      return 'requested';
    } catch {
      return 'failed';
    } finally {
      busy = false;
    }
  });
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
    const build = app.isPackaged ? await startPackagedService() : undefined;
    if (app.isPackaged && !build) return app.quit();
    if (!app.isPackaged) {
      const health = await fetch(origin + routes.health, { redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!health.ok || (await health.json()).service !== 'twist-dev') {
        throw new Error(`Unexpected local service at ${origin}`);
      }
    }
    // An older service may still be serving a toolbar without room for the window buttons.
    const integrated = process.platform === 'darwin';
    if (build) {
      session.defaultSession.webRequest.onHeadersReceived({ urls: [origin + '/*'] }, (details, done) => {
        const header = Object.entries(details.responseHeaders ?? {}).find(([key]) => key.toLowerCase() === 'x-twist-build');
        done({ cancel: details.resourceType === 'mainFrame' && header?.[1][0] !== build });
      });
    }
    const width = 1280;
    function windowButtons(width: number) {
      const { gap } = panelSpacing(width, true);
      return { x: gap, y: gap + 5 };
    }
    const window = new BrowserWindow({
      width,
      titleBarStyle: integrated ? 'hidden' : 'default',
      trafficLightPosition: integrated ? windowButtons(width) : undefined,
      height: 820,
      minWidth: 360,
      minHeight: 520,
      show: false,
      backgroundColor: '#0d1015',
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true,
        preload: app.isPackaged
          ? join(resources, 'app.asar', 'preload.cjs') : join(__dirname, 'fullscreen.cjs'),
      },
    });
    enableEditMenu(window, origin);
    {
      let sent: boolean | undefined;
      function syncFrame(fullscreen: boolean, replay = true) {
        if (integrated && !fullscreen) window.setWindowButtonPosition(windowButtons(window.getContentBounds().width));
        if (replay || sent !== fullscreen) {
          window.webContents.send('native-fullscreen', fullscreen);
          sent = fullscreen;
        }
      }
      // Native transitions are asynchronous. Use their direction directly and replay for each new document.
      const refresh = () => syncFrame(window.isFullScreen(), false);
      const replay = () => syncFrame(window.isFullScreen());
      window.webContents.on('dom-ready', replay);
      window.webContents.on('did-finish-load', replay);
      window.on('enter-full-screen', () => syncFrame(true));
      window.on('leave-full-screen', () => syncFrame(false));
      window.on('resize', refresh);
      window.on('show', replay);
      window.on('restore', replay);
      window.on('focus', refresh);
    }
    window.webContents.ipc.on('open-terminal-link', (event, href: unknown, foreground: unknown) => {
      if (event.senderFrame !== window.webContents.mainFrame || typeof href !== 'string' ||
        typeof foreground !== 'boolean' || new URL(window.webContents.mainFrame.url).origin !== origin) return;
      const url = URL.parse(href);
      if (url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
        void openTarget(url.href, { background: !foreground }).catch(() => console.error('Could not open terminal link'));
      }
    });
    window.webContents.ipc.on('open-markdown-link', (event, href: unknown) => {
      if (event.senderFrame !== window.webContents.mainFrame || typeof href !== 'string' ||
        new URL(window.webContents.mainFrame.url).origin !== origin) return;
      const url = URL.parse(href);
      if (url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
        void shell.openExternal(url.href).catch(() => console.error('Could not open Markdown link'));
      }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    const restart = app.isPackaged ? setupAbout(window, serviceCommand, startPackagedService, resources) : undefined;
    if (build) {
      enableProjectDrop(window, origin, build);
      if (process.platform === 'darwin') enableProjectAccess(window);
      window.webContents.ipc.handle('tool-usage', (event, pid) =>
        event.senderFrame === window.webContents.mainFrame && new URL(window.webContents.mainFrame.url).origin === origin &&
        Number.isSafeInteger(pid) && pid > 0 ? sampleUsage(pid) : null);
    }
    await window.loadURL(origin);
    window.show();
    if (restart && (integrated || process.platform === 'win32')) {
      void enableUpdates(window, restart, restart.prepareInstall,
        startPackagedService).then(restart.setUpdateCheck).catch(error => console.error('Update initialization failed', error));
    }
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
