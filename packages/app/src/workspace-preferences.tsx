import { useEffect, useLayoutEffect, useState } from 'react';
import { Settings, ExternalLink, Monitor, Moon, Sun, SunMoon, Languages, Terminal, Save } from 'lucide-react';
import type { useWorkspace } from '@twist/client';
import { languages, themes } from '@twist/core';
import { i18n, useLocale } from '@twist/i18n';
import type { ClientKind, Preferences } from '@twist/types';
import { Choice, IconButton, Modal } from '@twist/ui';
import { ShortcutPanel } from './shortcut-panel';

const icons = { dark: Moon, light: Sun, system: Monitor };
const row = 'preference flex flex-wrap items-center justify-between gap-3 border-t pt-2 mt-2';
const reviewKey = 'twist.reviewForeground';

function reviewForeground() {
  try { return localStorage.getItem(reviewKey) === '1'; } catch { return false; }
}

export function useWorkspacePreferences(client: ClientKind, preferences: Preferences | undefined,
  update: ReturnType<typeof useWorkspace>['update'], connected: boolean) {
  const { t } = useLocale();
  const { language = 'en', theme = 'dark', skippedConfirmations = [] } = preferences ?? {};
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
      <label className={row}>
        <span className="flex items-center gap-3 text-sm"><Save size={17} aria-hidden />{t('sourceAutoSave')}</span>
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={!!preferences?.autoSave} disabled={disabled}
          onChange={event => update.mutate({ autoSave: event.target.checked })} />
      </label>
      <div className={row}>
        <span className="flex items-center gap-3 text-sm"><Terminal size={17} aria-hidden />{t('terminalPrompts')}</span>
        {!!skippedConfirmations.length && <button type="button" className="action" disabled={disabled}
          onClick={() => update.mutate({ resetConfirmations: true })}>{t('resetTerminalConfirmations')}</button>}
        <dl className="muted flex flex-wrap justify-between gap-2 w-full text-sm">
          {(['idleShell', 'serviceTerminal'] as const).map(kind => <div key={kind} className="flex gap-2">
            <dt>{t(kind)}</dt>
            <dd>{t(skippedConfirmations.includes(kind) ? 'promptSkipped' : 'promptEnabled')}</dd>
          </div>)}
        </dl>
      </div>
      {desktop && <div className={row}>
        <span className="flex items-center gap-3 text-sm"><ExternalLink size={17} aria-hidden />{t('reviewLinks')}</span>
        <Choice label={t('reviewLinks')} value={foreground ? 'foreground' : 'background'} disabled={disabled}
          choices={[{ value: 'background', label: t('reviewBackground') }, { value: 'foreground', label: t('reviewForeground') }]}
          onChange={value => saveForeground(value === 'foreground')} />
      </div>}
      <div className={row}>
        <ShortcutPanel client={client} />
      </div>
      {(update.isError || failed) && <p role="alert" className="error mt-4 text-sm">{t('saveFailed')}</p>}
    </Modal>
  );

  return { settings, reviewForeground: desktop && foreground };
}
