import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { Settings, Monitor, Moon, Sun, SunMoon, Languages } from 'lucide-react';
import { useWorkspace } from '@twist/client';
import { defaultLayout, languages, themes } from '@twist/core';
import { i18n, useLocale } from '@twist/i18n';
import type { ClientKind, Layout } from '@twist/types';
import { Choice, IconButton, Modal, TooltipProvider } from '@twist/ui';
import { ServicePanel } from './service-panel';
import { Workbench } from './workbench';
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
  const { state, connection, update, ticket, pendingLayouts, saveLayout } = useWorkspace(client);
  const { t } = useLocale();
  const { language = 'en', theme = 'dark' } = state?.preferences ?? {};
  const connected = connection === 'connected';
  const disabled = !connected || update.isPending;
  const layout = state?.preferences.layout ?? defaultLayout;

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = theme;
    if (i18n.language !== language) void i18n.changeLanguage(language);
  }, [language, theme]);

  const settings = (
    <Modal title={t('preferences')} description={t('shared')} closeLabel={t('close')}
      trigger={<IconButton label={t('preferences')}><Settings size={17} aria-hidden /></IconButton>}>
      <div className="preference flex flex-wrap items-center justify-between gap-3 border-t py-2">
        <span className="flex items-center gap-3 text-sm"><SunMoon size={17} aria-hidden />{t('theme')}</span>
        <Choice label={t('theme')} value={theme} disabled={disabled}
          choices={themes.map(value => ({ value, label: t(value), icon: icons[value] }))}
          onChange={value => update.mutate({ theme: value })} />
      </div>
      <div className="preference flex flex-wrap items-center justify-between gap-3 border-t pt-2">
        <span className="flex items-center gap-3 text-sm"><Languages size={17} aria-hidden />{t('language')}</span>
        <Choice label={t('language')} value={language} disabled={disabled}
          choices={languages.map(value => ({ value, label: t(value) }))}
          onChange={value => update.mutate({ language: value })} />
      </div>
      {update.isError && <p role="alert" className="error mt-4 text-sm">{t('saveFailed')}</p>}
    </Modal>
  );

  return (
    <TooltipProvider delayDuration={350}>
      <Workbench client={client} ticket={ticket} state={connected ? state : undefined}
        layout={pendingLayouts.reduce<Layout>((next, patch) => ({ ...next, ...patch }), layout)}
        save={saveLayout} settings={settings}
        status={showOutput => <>
          {update.isError && <span className="error truncate" role="alert">{t('saveFailed')}</span>}
          <ServicePanel client={client} state={connected ? state : undefined} status={t(connection)} showOutput={showOutput} />
        </>} />
    </TooltipProvider>
  );
}
