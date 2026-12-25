import { AppWindow, Globe, Server } from 'lucide-react';
import { clients, loopback } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind, WorkspaceSnapshot } from '@twist/types';

const icons = { web: Globe, desktop: AppWindow };

export function ServicePanel({ client, state }: { client: ClientKind; state?: WorkspaceSnapshot }) {
  const { t } = useLocale();
  const runtime = state?.runtime;
  const details = {
    host: runtime && `${loopback}:${runtime.port}`,
    platform: runtime && `${runtime.platform} · ${runtime.arch}`,
    runtime: runtime?.node,
  };

  return (
    <section className="panel overflow-hidden rounded-xl border">
      <div className="px-6 py-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Server className="accent" size={18} aria-hidden />{t('local')}
        </h2>
        <dl className="mt-5 grid gap-4 sm:grid-cols-3">
          {Object.entries(details).map(([key, value]) => (
            <div key={key}>
              <dt className="muted text-xs">{t(key)}</dt>
              <dd className="mt-1 font-mono text-sm">{value ?? '—'}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="grid gap-3 border-t p-5 sm:grid-cols-2" aria-label={t('connections')}>
        {clients.map(kind => {
          const Icon = icons[kind];
          return (
            <div key={kind} className="client flex items-center gap-3 rounded-lg border px-4 py-3">
              <Icon size={18} className="muted" aria-hidden />
              <span className="text-sm font-medium">{t(kind)}</span>
              {kind === client && <span className="accent text-xs">{t('current')}</span>}
              <span className="ml-auto font-mono text-sm" title={t('sessions')}>{state?.clients[kind] ?? '—'}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
