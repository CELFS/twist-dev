import { app, dialog, Menu, MenuItem, nativeImage, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { serviceOrigin, type RestartGuard } from '@twist/core';
import { localExecutable } from './local-build';
import en from '../../../packages/i18n/src/en.json';
import zh from '../../../packages/i18n/src/zh.json';

export const blockers = {
  clients: 'updateClients', sessions: 'restartSessions', work: 'updateWork', handoff: 'updateHandoff',
} as const;

export function setupAbout(window: BrowserWindow, command: (action: 'prepare-update' | 'confirm-restart') => Promise<string>,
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
    guard = state === 'clear' || state === 'drafts' || state === 'handoff' ? state : 'busy';
  });
  window.on('close', event => { if (active && !quitting) event.preventDefault(); });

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
