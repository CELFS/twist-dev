import { useEffect, useLayoutEffect, useState } from 'react';
import { Settings, ExternalLink, Monitor, Moon, Sun, SunMoon, Languages, Clock, Save, Terminal } from 'lucide-react';
import type { useWorkspace } from '@twist/client';
import { clockModes, languages, themes } from '@twist/core';
import { i18n, useLocale } from '@twist/i18n';
import type { ClientKind, Preferences, Project } from '@twist/types';
import { Choice, IconButton, Modal } from '@twist/ui';
import { ProjectAccess } from './project-access';
import { ShortcutPanel } from './shortcut-panel';

const icons = { dark: Moon, light: Sun, system: Monitor };
const clockLabels = { off: 'clockOff', fullscreen: 'clockFullscreen', always: 'clockAlways' };
const row = 'preference flex flex-wrap items-center justify-between gap-3 border-t pt-2 mt-2';
const reviewKey = 'twist.reviewForeground';

function reviewForeground() {
  try { return localStorage.getItem(reviewKey) === '1'; } catch { return false; }
}

export function useWorkspacePreferences(client: ClientKind, preferences: Preferences | undefined,
  update: ReturnType<typeof useWorkspace>['update'], connected: boolean, projects: Project[]) {
  const { t } = useLocale();
  const { language = 'en', theme = 'dark', clock = 'always' } = preferences ?? {};
  const disabled = !connected || update.isPending;
  const desktop = client === 'desktop';

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = theme;
    if (i18n.language !== language) void i18n.changeLanguage(language);
  }, [language, theme]);

  const [foreground, setForeground] = useState(() => desktop && reviewForeground());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    function sync(event: StorageEvent) {
      if (event.key === reviewKey || event.key === null) {
        setForeground(reviewForeground());
        setFailed(false);
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [desktop]);

  function saveForeground(value: boolean) {
    try {
      localStorage.setItem(reviewKey, value ? '1' : '0');
      setForeground(value);
      setFailed(false);
    } catch { setFailed(true); }
  }

  const settings = (
    <Modal title={t('preferences')} description={t(desktop ? 'sharedAppearance' : 'shared')} closeLabel={t('close')}
      trigger={<IconButton label={t('preferences')}><Settings size={17} aria-hidden /></IconButton>}>
      <div className={row}>
        <span className="flex items-center gap-3 text-sm"><SunMoon size={17} aria-hidden />{t('theme')}</span>
        <Choice label={t('theme')} value={theme} disabled={disabled}
          choices={themes.map(value => ({ value, label: t(value), icon: icons[value] }))}
          onChange={value => update.mutate({ theme: value })} />
      </div>
      <div className={row}>
        <span className="flex items-center gap-3 text-sm"><Languages size={17} aria-hidden />{t('language')}</span>
        <Choice label={t('language')} value={language} disabled={disabled}
          choices={languages.map(value => ({ value, label: t(value) }))}
          onChange={value => update.mutate({ language: value })} />
      </div>
      <div className={row}>
        <span className="flex items-center gap-3 text-sm"><Clock size={17} aria-hidden />{t('clock')}</span>
        <Choice label={t('clock')} value={clock} disabled={disabled}
          choices={clockModes.map(value => ({ value, label: t(clockLabels[value]) }))}
          onChange={value => update.mutate({ clock: value })} />
      </div>
      <label className={row}>
        <span className="flex items-center gap-3 text-sm"><Save size={17} aria-hidden />{t('sourceAutoSave')}</span>
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={!!preferences?.autoSave} disabled={disabled}
          onChange={event => update.mutate({ autoSave: event.target.checked })} />
      </label>
      <label className={row}>
        <span className="flex items-center gap-3 text-sm"><Terminal size={17} aria-hidden />{t('restoreTerminals')}</span>
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={!!preferences?.restoreTerminals} disabled={disabled}
          onChange={event => update.mutate({ restoreTerminals: event.target.checked })} />
      </label>
      {desktop && <div className={row}>
        <span className="flex items-center gap-3 text-sm"><ExternalLink size={17} aria-hidden />{t('reviewLinks')}</span>
        <Choice label={t('reviewLinks')} value={foreground ? 'foreground' : 'background'} disabled={disabled}
          choices={[{ value: 'background', label: t('reviewBackground') }, { value: 'foreground', label: t('reviewForeground') }]}
          onChange={value => saveForeground(value === 'foreground')} />
      </div>}
      <div className={row}>
        <ProjectAccess projects={projects} connected={connected} />
      </div>
      <div className={row}>
        <ShortcutPanel client={client} />
      </div>
      {(update.isError || failed) && <p role="alert" className="error mt-4 text-sm">{t('saveFailed')}</p>}
    </Modal>
  );

  return { settings, reviewForeground: desktop && foreground };
}
