import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { Layers3, Monitor, Moon, Sun, SunMoon, Languages } from 'lucide-react';
import { useWorkspace } from '@twist/client';
import { languages, themes } from '@twist/core';
import { i18n, useLocale } from '@twist/i18n';
import type { ClientKind } from '@twist/types';
import { Choice } from '@twist/ui';
import { ServicePanel } from './service-panel';
import './styles.css';

const queries = new QueryClient();
const icons = { dark: Moon, light: Sun, system: Monitor };

export function App({ client }: { client: ClientKind }) {
  return (
    <QueryClientProvider client={queries}>
      <Workspace client={client} />
    </QueryClientProvider>
  );
}

function Workspace({ client }: { client: ClientKind }) {
  const { state, connection, update } = useWorkspace(client);
  const { t } = useLocale();
  const { language = 'en', theme = 'dark' } = state?.preferences ?? {};
  const connected = connection === 'connected';
  const disabled = !connected || update.isPending;

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = theme;
    if (i18n.language !== language) void i18n.changeLanguage(language);
  }, [language, theme]);

  return (
    <div className="min-h-dvh">
      <header className="topbar flex items-center gap-3 border-b px-5 py-4 sm:px-8">
        <Layers3 className="accent" size={24} aria-hidden />
        <strong className="text-[16px] tracking-tight">Twist Dev</strong>
        <span className="muted hidden border-l pl-3 text-sm sm:block">{t(client)}</span>
        <div className="ml-auto flex items-center gap-2 text-xs font-medium" role="status">
          <span className="indicator" data-connected={connected} />
          {t(connection)}
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-5 py-9 sm:px-10 sm:py-14">
        <h1 className="mb-7 text-3xl font-semibold tracking-tight">{t('workspace')}</h1>
        <ServicePanel client={client} state={connected ? state : undefined} />
        <section className="panel mt-5 overflow-hidden rounded-xl border">
          <div className="px-6 pt-5 pb-3">
            <h2 className="text-base font-semibold">{t('preferences')}</h2>
            <p className="muted mt-1 text-sm">{t('shared')}</p>
          </div>
          <div className="preference flex flex-wrap items-center justify-between gap-3 px-6 py-4">
            <span className="flex items-center gap-3 text-sm"><SunMoon size={17} aria-hidden />{t('theme')}</span>
            <Choice label={t('theme')} value={theme} disabled={disabled}
              choices={themes.map(value => ({ value, label: t(value), icon: icons[value] }))}
              onChange={value => update.mutate({ theme: value })} />
          </div>
          <div className="preference flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
            <span className="flex items-center gap-3 text-sm"><Languages size={17} aria-hidden />{t('language')}</span>
            <Choice label={t('language')} value={language} disabled={disabled}
              choices={languages.map(value => ({ value, label: t(value) }))}
              onChange={value => update.mutate({ language: value })} />
          </div>
          {update.isError && <p role="alert" className="px-6 pb-4 text-sm text-red-500">{t('saveFailed')}</p>}
        </section>
      </main>
    </div>
  );
}
