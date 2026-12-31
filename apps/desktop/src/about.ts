import { app, dialog, Menu, MenuItem, nativeImage, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { serviceOrigin, type RestartGuard, type StopItem, type UpdateStatus } from '@twist/core';
import { localExecutable } from './local-build';
import en from '../../../packages/i18n/src/en.json';
import zh from '../../../packages/i18n/src/zh.json';

export const blockers = {
  clients: 'updateClients', sessions: 'restartSessions', work: 'updateWork', handoff: 'updateHandoff',
} as const;

export function setupAbout(window: BrowserWindow, command: (action: 'restart' | 'desktop-close' | 'confirm-close') => Promise<string>,
  restore: () => Promise<unknown>, resources: string) {
  const languages = new Map([['zh', zh], ['en', en]]);
  let language = new Intl.Locale(app.getLocale()).language;
  const t = (key: keyof typeof en) => languages.get(language)?.[key] ?? key;
  const contents = window.webContents;
  let guard: RestartGuard = 'busy';
  let active = false;
  let installing = false;
  let quitting = false;
  let checkUpdates: (() => Promise<UpdateStatus | undefined>) | undefined;
  let updateItem: MenuItem | undefined;
  contents.on('did-start-loading', () => { guard = 'busy'; });
  contents.ipc.on('restart-state', (event, locale, state) => {
    if (event.senderFrame !== contents.mainFrame || event.senderFrame.url !== serviceOrigin + '/') return;
    if (languages.has(locale)) language = locale;
    guard = state === 'clear' || state === 'offline' || state === 'drafts' || state === 'handoff' ? state : 'busy';
  });
  let attempt = 0;
  let checked = 0;
  contents.ipc.on('close-checked', (event, id) => {
    if (event.senderFrame === contents.mainFrame && event.senderFrame.url === serviceOrigin + '/' && id === attempt) checked = id;
  });
  // Both the last window button and Cmd+Q pass through close. Reloading the page does not.
  window.on('close', event => {
    if (quitting || installing) return;
    event.preventDefault();
    if (active) return;
    active = true;
    void closeWorkbench().finally(() => { if (!quitting) active = false; });
  });

  contents.on('will-prevent-unload', () => {
    if (!quitting) return;
    quitting = false;
    active = false;
    void restore().catch(() => {});
  });

  async function checkRenderer() {
    contents.send('close-check', ++attempt);
    for (let i = 0; i < 100 && (checked !== attempt || guard === 'busy'); i++) await wait(50);
    return checked === attempt && guard !== 'busy';
  }

  async function quitCompletely() {
    if (active || installing || quitting) return;
    active = true;
    try {
      if (!window.isDestroyed()) await closeWorkbench(true);
    } finally {
      if (!quitting) active = false;
    }
  }

  async function prepareStop(mode: 'close' | 'complete' | 'restart' | 'update'): Promise<boolean | 'cancelled'> {
    const close = mode === 'close' || mode === 'complete';
    const message = t(mode === 'complete' ? 'quitCompletely' : close ? 'close' : mode === 'update' ? 'updateRestart' : 'restartApp');
    async function check(confirmed: boolean) {
      if (contents.isCrashed()) return mode === 'close' ? 'shared' : 'offline';
      if (!await checkRenderer()) return 'busy';
      if (guard !== 'clear' && !(mode !== 'complete' && guard === 'offline')) return guard;
      return command(close ? confirmed ? 'confirm-close' : 'desktop-close' : 'restart');
    }
    let result: string;
    window.setEnabled(false);
    window.setProgressBar(2);
    try {
      result = await check(false);
      // Keep the renderer and server rechecks together while input is suspended.
      if (close && result.startsWith('details:') && JSON.parse(result.slice(8)).idle) result = await check(true);
    } finally {
      if (!window.isDestroyed()) {
        window.setEnabled(true);
        window.setProgressBar(-1);
      }
    }
    if (close && result.startsWith('details:')) {
      const { items }: { items: StopItem[] } = JSON.parse(result.slice(8));
      const target = items.find(item => !item.service && item.status !== 'idleTerminal' && item.id) ??
        items.find(item => !item.id) ?? items.find(item => item.service);
      const detail = target ? [target.project, target.number && '#' + target.number, t(target.status)]
        .filter(Boolean).join(' · ').replace(/[\x00-\x1f\x7f]/g, ' ') : t('restartBusy');
      const locate = target?.id || target && ['queued', 'starting', 'stopping', 'installing'].includes(target.status);
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning', message, detail, defaultId: 0, cancelId: 0,
        buttons: locate ? [t('restartCancel'), t(target?.id ? 'locateTerminal' : 'runTasks')] : [t('close')],
      });
      if (locate && response === 1) contents.send('locate-work', target?.id);
      return false;
    }
    // Ordinary quit can leave a shared backend running. Complete quit needs a verified stop.
    if (result === 'stopped' || mode === 'close' && result === 'shared') return true;
    const warning = result === 'drafts' ? close ? 'branchDrafts' : 'updateDrafts' :
      result === 'clients' || result === 'shared' ? 'quitShared' :
        result === 'offline' ? 'consoleFailed' : Object.hasOwn(blockers, result) ? blockers[result as keyof typeof blockers] : 'restartBusy';
    await dialog.showMessageBox(window, { type: 'warning', message, detail: t(warning), buttons: [t('close')] });
    return mode === 'update' ? 'cancelled' : false;
  }

  async function closeWorkbench(complete = false) {
    try {
      if (await prepareStop(complete ? 'complete' : 'close') !== true || window.isDestroyed()) return;
      quitting = true;
      if (complete) return app.quit();
      window.close();
    } catch {
      quitting = false;
      await restore().catch(() => {});
      if (!window.isDestroyed()) await dialog.showMessageBox(window, { type: 'error', message: t('close'), detail: t('consoleFailed') });
    }
  }

  async function aboutChoice(options: Electron.MessageBoxOptions) {
    const mac = process.platform === 'darwin';
    const check = mac ? undefined : checkUpdates;
    const buttons = [t('close'), t('restartApp')];
    if (check) buttons.push(t('checkForUpdates'));
    // Electron highlights an NSAlert button when defaultId and cancelId match. Keep Esc on Close.
    const { response } = await dialog.showMessageBox(window, { ...options, buttons, defaultId: mac ? -1 : 0, cancelId: 0 });
    if (response === 2 && check) await showUpdateResult(check);
    return response === 1;
  }

  async function showUpdateResult(check: () => Promise<UpdateStatus | undefined>) {
    let detail: string;
    try {
      const status = await check();
      if (!status) detail = t('updateCurrent');
      else {
        const phase = status.phase;
        const key = phase === 'ready' || phase === 'blocked' ? 'updateReadyVersion' : 'updateFound';
        detail = t(key).replace('{{version}}', status.version);
        if (status.restriction) detail += '\n' + t(status.restriction);
        if (phase === 'downloading' || phase === 'verifying') detail += '\n' + t(phase === 'downloading' ? 'updateDownloading' : 'updateVerifying');
      }
    } catch {
      detail = t('updateCheckFailed');
    }
    if (!window.isDestroyed())
      await dialog.showMessageBox(window, { message: t('checkForUpdates'), detail, buttons: [t('close')] });
  }

  async function checkFromMenu() {
    if (!updateItem || !checkUpdates || active || installing || quitting || window.isDestroyed()) return;
    active = true;
    updateItem.enabled = false;
    try {
      await showUpdateResult(checkUpdates);
    } finally {
      active = false;
      updateItem.enabled = !!checkUpdates;
    }
  }

  async function restartWorkbench(showAbout: boolean) {
    if (active || installing || quitting) return;
    active = true;
    let preparing = false;
    try {
      if (showAbout && process.platform === 'win32') {
        if (!await aboutChoice({
          message: app.getName(), detail: t('appVersion') + ' ' + app.getVersion() + '\n© CELFS',
        })) return;
      } else if (showAbout) {
        const plist = join(resources, '../Info.plist');
        const field = async (name: string) => (await promisify(execFile)('/usr/bin/plutil', ['-extract', name, 'raw', plist])).stdout.trim();
        // resources is resolved at launch, even if a newer build replaces the launcher target.
        const [copyright, signature] = await Promise.all([
          field('NSHumanReadableCopyright'),
          promisify(execFile)('/usr/bin/codesign', ['-d', '--verbose=3', join(resources, '../..')], { timeout: 2000 })
            .then(({ stderr }) => /^CDHash=([0-9a-f]{40})$/m.exec(stderr)?.[1]?.slice(0, 8))
            .catch(() => undefined),
        ]);
        // Read the running app's icon directly. The macOS file icon loader traps on the large size.
        const icon = nativeImage.createFromNamedImage('NSImageNameApplicationIcon');
        if (!await aboutChoice({
          type: 'none', icon: icon.isEmpty() ? undefined : icon, message: app.getName(),
          detail: t('appVersion') + ' ' + app.getVersion() + (signature ? ' (' + signature + ')' : '') + '\n' + copyright,
        })) return;
      }
      const execPath = process.platform === 'win32' ? process.execPath : await localExecutable(resources);
      preparing = true;
      if (await prepareStop('restart') !== true) return;
      // Electron starts the replacement only after this process (and its single-instance lock) exits.
      const scheduled: unknown = app.relaunch(execPath ? { execPath, args: [] } : { args: [] });
      if (scheduled === false) throw new Error('Relaunch failed');
      quitting = true;
      app.quit();
    } catch {
      quitting = false;
      if (preparing) await restore().catch(() => {});
      await dialog.showMessageBox(window, { type: 'error', message: t('restartApp'), detail: t('restartFailed') });
    } finally {
      if (!quitting) active = false;
    }
  }

  const showAbout = () => void restartWorkbench(true);
  contents.ipc.on('show-about', event => {
    if (event.senderFrame === contents.mainFrame && event.senderFrame.url === serviceOrigin + '/') showAbout();
  });
  if (process.platform === 'win32') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: app.getName(), submenu: [
        { label: t('appVersion'), click: showAbout },
        { label: t('restartApp'), click: () => void restartWorkbench(false) },
        { label: t('quitCompletely') + '…', click: () => void quitCompletely() },
      ] },
      { role: 'editMenu' },
    ]));
  }
  const menu = Menu.getApplicationMenu();
  const group = menu?.items[0]?.submenu;
  const original = group?.items.find(item => item.role === 'about');
  if (menu && group && original) {
    // Electron's built-in role labels can differ from both Chromium's locale and the workbench language.
    const edit = menu.items.find(item => item.role?.toLowerCase() === 'editmenu')?.label;
    const native = [...languages.values()].find(labels => labels.edit === edit) ?? languages.get(language);
    const restartItem = new MenuItem({ label: native?.restartApp ?? 'restartApp', click: () => void restartWorkbench(false) });
    const quitItem = new MenuItem({ label: (native?.quitCompletely ?? 'quitCompletely') + '…', click: () => void quitCompletely() });
    original.visible = false;
    group.insert(0, new MenuItem({ label: original.label, click: showAbout }));
    if (process.platform === 'darwin') {
      updateItem = new MenuItem({
        label: (native?.checkForUpdatesMenu ?? 'checkForUpdatesMenu') + '…', enabled: false, click: () => void checkFromMenu(),
      });
      group.insert(1, updateItem);
    }
    group.insert(updateItem ? 2 : 1, restartItem);
    const quit = group.items.findIndex(item => item.role === 'quit');
    if (quit >= 0) group.insert(quit, quitItem);
    Menu.setApplicationMenu(menu);
  }
  return {
    setUpdateCheck(check: typeof checkUpdates) {
      checkUpdates = check;
      if (updateItem) updateItem.enabled = !!check;
    },
    prepareInstall: () => prepareStop('update'),
    begin() {
      if (active || installing || quitting || guard !== 'clear') return false;
      installing = true;
      return true;
    },
    end() { installing = false; },
  };
}
