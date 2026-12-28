import { app, dialog, Menu, MenuItem, nativeImage, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { serviceOrigin, type RestartGuard } from '@twist/core';
import { localExecutable } from './local-build';
import en from '../../../packages/i18n/src/en.json';
import zh from '../../../packages/i18n/src/zh.json';

export const blockers = {
  clients: 'updateClients', sessions: 'restartSessions', work: 'updateWork', handoff: 'updateHandoff',
} as const;

export function setupAbout(window: BrowserWindow, command: (action: 'prepare-update' | 'confirm-restart' | 'desktop-close') => Promise<string>,
  restore: () => Promise<unknown>, resources: string) {
  const languages = new Map([['zh', zh], ['en', en]]);
  let language = new Intl.Locale(app.getLocale()).language;
  const t = (key: keyof typeof en) => languages.get(language)?.[key] ?? key;
  const contents = window.webContents;
  let guard: RestartGuard = 'busy';
  let active = false;
  let installing = false;
  let quitting = false;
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

  async function checkRenderer() {
    contents.send('close-check', ++attempt);
    for (let i = 0; i < 100 && (checked !== attempt || guard === 'busy'); i++) await wait(50);
    return checked === attempt && guard !== 'busy';
  }

  async function quitCompletely() {
    if (active || installing || quitting) return;
    active = true;
    try {
      const quit = t('quitCompletely');
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning', message: quit, detail: t('quitCompletelyDetail'),
        buttons: [t('restartCancel'), quit], defaultId: 0, cancelId: 0,
      });
      if (response === 1 && !window.isDestroyed()) await closeWorkbench(true);
    } finally {
      if (!quitting) active = false;
    }
  }

  async function closeWorkbench(complete = false) {
    let warning: keyof typeof en | undefined;
    window.setEnabled(false);
    window.setProgressBar(2);
    try {
      if (complete && contents.isCrashed()) warning = 'consoleFailed';
      else if (!contents.isCrashed()) {
        if (!await checkRenderer()) warning = 'terminalStillRunning';
        else if (guard === 'drafts') warning = 'branchDrafts';
        else if (guard === 'handoff') warning = 'updateHandoff';
      }
      if (!warning) {
        const result = await command('desktop-close');
        // Ordinary quit can leave a shared backend running. Complete quit needs a verified stop.
        if (complete && (result === 'shared' || result === 'clients')) warning = 'quitShared';
        else if (result !== 'stopped' && result !== 'shared') {
          warning = result === 'handoff' ? 'updateHandoff' : result === 'sessions' ? 'restartSessions' : 'terminalStillRunning';
        }
        if (guard === 'drafts') warning = 'branchDrafts';
      }
    } catch { warning = 'consoleFailed'; }
    finally {
      if (!window.isDestroyed()) {
        window.setEnabled(true);
        window.setProgressBar(-1);
      }
    }
    if (window.isDestroyed()) return;
    if (warning) {
      await dialog.showMessageBox(window, { type: 'warning', message: t(complete ? 'quitCompletely' : 'close'), detail: t(warning), buttons: [t('close')] });
      return;
    }
    quitting = true;
    if (complete) return app.quit();
    window.close();
    if (!window.isDestroyed()) quitting = false;
  }

  async function restartWorkbench(showAbout: boolean) {
    if (active || installing || quitting) return;
    active = true;
    let preparing = false;
    try {
      const restart = t('restartApp');
      if (showAbout) {
        const plist = join(resources, '../Info.plist');
        const field = async (name: string) => (await promisify(execFile)('/usr/bin/plutil', ['-extract', name, 'raw', plist])).stdout.trim();
        const [copyright, version] = await Promise.all([field('NSHumanReadableCopyright'), field('CFBundleVersion')]);
        // Read the running app's icon directly. The macOS file icon loader traps on the large size.
        const icon = nativeImage.createFromNamedImage('NSImageNameApplicationIcon');
        const { response } = await dialog.showMessageBox(window, {
          type: 'none', icon: icon.isEmpty() ? undefined : icon, message: app.getName(),
          detail: t('appVersion') + ' ' + app.getVersion() + ' (' + version + ')\n' + copyright,
          buttons: [t('close'), restart], defaultId: 0, cancelId: 0,
        });
        if (response !== 1) return;
      }
      const warn = (message: keyof typeof en) => dialog.showMessageBox(window, {
        type: 'warning', message: restart, detail: t(message), buttons: [t('close')],
      });
      let execPath: string | undefined;
      async function prepare(action: 'prepare-update' | 'confirm-restart') {
        execPath = await localExecutable(resources);
        window.setEnabled(false);
        try {
          if (contents.isCrashed() || !await checkRenderer()) return 'busy';
          if (guard !== 'clear') return guard;
          preparing = true;
          return await command(action);
        } finally { window.setEnabled(true); }
      }
      let result = await prepare('prepare-update');
      if (result === 'idle') {
        preparing = false;
        const confirm = await dialog.showMessageBox(window, {
          type: 'warning', message: restart, detail: t('restartIdle'),
          buttons: [t('restartCancel'), t('restartEnd')], defaultId: 0, cancelId: 0,
        });
        if (confirm.response !== 1) return;
        result = await prepare('confirm-restart');
      }
      if (result !== 'stopped') {
        preparing = false;
        if (result === 'drafts') return await warn('updateDrafts');
        return await warn(Object.hasOwn(blockers, result) ? blockers[result as keyof typeof blockers] : 'restartBusy');
      }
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
    group.insert(0, new MenuItem({ label: original.label, click: () => void restartWorkbench(true) }));
    group.insert(1, restartItem);
    const quit = group.items.findIndex(item => item.role === 'quit');
    if (quit >= 0) group.insert(quit, quitItem);
    Menu.setApplicationMenu(menu);
  }
  return {
    begin() {
      if (active || installing || guard !== 'clear') return false;
      installing = true;
      return true;
    },
    end() { installing = false; },
  };
}
