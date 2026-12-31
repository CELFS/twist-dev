import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useWorkspace } from '@twist/client';
import { defaultLayout } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind, Layout } from '@twist/types';
import { TooltipProvider } from '@twist/ui';
import { ChangePathView } from './change-path-tip';
import { ServicePanel } from './service-panel';
import { Workbench } from './workbench';
import { useWorkspacePreferences } from './workspace-preferences';
import './styles.css';

const queries = new QueryClient();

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
  const connected = connection === 'connected';
  const layout = state?.preferences.layout ?? defaultLayout;
  const { settings, reviewForeground } = useWorkspacePreferences(client, state?.preferences, update, connected, state?.projects ?? []);

  return (
    <TooltipProvider delayDuration={0}>
      <ChangePathView value={{ tree: !!state?.preferences.changePathTree, save: changePathTree => update.mutate({ changePathTree }) }}>
        <Workbench client={client} reviewForeground={reviewForeground} ticket={ticket} state={connected ? state : undefined}
          layout={pendingLayouts.reduce<Layout>((next, patch) => ({ ...next, ...patch }), layout)}
          saveCheckout={checkoutNewBranch => update.mutate({ checkoutNewBranch })}
          save={saveLayout} settings={settings}
          status={showOutput => <>
            {update.isError && <span className="error truncate" role="alert">{t('saveFailed')}</span>}
            <ServicePanel client={client} state={connected ? state : undefined} status={t(connection)} showOutput={showOutput} />
          </>} />
      </ChangePathView>
    </TooltipProvider>
  );
}
