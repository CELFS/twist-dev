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

  async function closeWorkbench() {
    let warning: keyof typeof en | undefined;
    window.setEnabled(false);
    window.setProgressBar(2);
    try {
      if (!contents.isCrashed()) {
        contents.send('close-check', ++attempt);
        for (let i = 0; i < 100 && (checked !== attempt || guard === 'busy'); i++) await wait(50);
        if (checked !== attempt || guard === 'busy') warning = 'terminalStillRunning';
        else if (guard === 'drafts') warning = 'branchDrafts';
        else if (guard === 'handoff') warning = 'updateHandoff';
      }
      if (!warning) {
        const result = await command('desktop-close');
        if (result !== 'stopped' && result !== 'shared') {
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
      await dialog.showMessageBox(window, { type: 'warning', message: t('close'), detail: t(warning), buttons: [t('close')] });
      return;
    }
    quitting = true;
    window.close();
    if (!window.isDestroyed()) quitting = false;
  }

  async function about() {
    if (active || installing) return;
    active = true;
    let preparing = false;
    try {
      const plist = join(resources, '../Info.plist');
      const field = async (name: string) => (await promisify(execFile)('/usr/bin/plutil', ['-extract', name, 'raw', plist])).stdout.trim();
      const [copyright, version] = await Promise.all([field('NSHumanReadableCopyright'), field('CFBundleVersion')]);
      // Read the running app's icon directly. The macOS file icon loader traps on the large size.
      const icon = nativeImage.createFromNamedImage('NSImageNameApplicationIcon');
      const restart = t('restartApp');
      const { response } = await dialog.showMessageBox(window, {
        type: 'none', icon: icon.isEmpty() ? undefined : icon, message: app.getName(),
        detail: t('appVersion') + ' ' + app.getVersion() + ' (' + version + ')\n' + copyright,
        buttons: [t('close'), restart], defaultId: 0, cancelId: 0,
      });
      if (response !== 1) return;
      const warn = (message: keyof typeof en) => dialog.showMessageBox(window, {
        type: 'warning', message: restart, detail: t(message), buttons: [t('close')],
      });
      function blocked() {
        return guard === 'drafts' ? 'updateDrafts' : guard === 'handoff' ? 'updateHandoff' :
          guard !== 'clear' ? 'restartBusy' : undefined;
      }
      const reason = blocked();
      if (reason) return await warn(reason);
      let execPath = await localExecutable(resources);
      const afterVerification = blocked();
      if (afterVerification) return await warn(afterVerification);
      async function prepare(action: 'prepare-update' | 'confirm-restart') {
        preparing = true;
        window.setEnabled(false);
        try { return await command(action); }
        finally { window.setEnabled(true); }
      }
      let result = await prepare('prepare-update');
      if (result === 'idle') {
        preparing = false;
        const confirm = await dialog.showMessageBox(window, {
          type: 'warning', message: restart, detail: t('restartIdle'),
          buttons: [t('restartCancel'), t('restartEnd')], defaultId: 0, cancelId: 0,
        });
        if (confirm.response !== 1) return;
        execPath = await localExecutable(resources);
        const reason = blocked();
        if (reason) return await warn(reason);
        result = await prepare('confirm-restart');
      }
      if (result !== 'stopped') {
        preparing = false;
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
    original.visible = false;
    group.insert(0, new MenuItem({ label: original.label, click: () => void about() }));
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
