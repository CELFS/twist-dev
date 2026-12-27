import { useId } from 'react';
import { AppWindow, Globe, Server } from 'lucide-react';
import { clients, loopback } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind, WorkspaceSnapshot } from '@twist/types';

const icons = { web: Globe, desktop: AppWindow };

export function ServicePanel({ client, state, status }: { client: ClientKind; state?: WorkspaceSnapshot; status: string }) {
  const { t } = useLocale();
  const id = useId();
  const runtime = state?.runtime;
  const details = {
    host: runtime && `${loopback}:${runtime.port}`,
    platform: runtime && `${runtime.platform} · ${runtime.arch}`,
    runtime: runtime?.node,
  };

  return (
    <>
      <span id={id + '-status'} className="sr-only" role="status">{status}</span>
      <button type="button" className="service-trigger ml-auto flex items-center gap-3 rounded pl-2 py-1"
        popoverTarget={id} aria-controls={id} aria-describedby={id + '-status'}>
        <span className="sr-only">{t('local')}</span>
        <span className="indicator" data-connected={!!state} />
        {clients.map(kind => {
          const Icon = icons[kind];
          return (
            <span key={kind} className="flex items-center gap-1 tabular-nums" aria-current={kind === client}>
              <Icon size={14} aria-hidden />
              <span className="sr-only">{t(kind)} {t('sessions')}</span>
              {state?.clients[kind] ?? '—'}
            </span>
          );
        })}
      </button>
      <section id={id} popover="auto" className="service-popover popup panel custom-scrollbar" aria-label={t('local')}>
        <div className="flex items-center justify-between gap-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Server className="accent" size={16} aria-hidden />{t('local')}
          </h2>
          <span className="flex items-center gap-2"><span className="indicator" data-connected={!!state} />{status}</span>
        </div>
        <dl className="my-3 grid gap-2">
          {Object.entries(details).map(([key, value]) => (
            <div key={key} className="flex justify-between gap-4">
              <dt className="muted text-xs">{t(key)}</dt>
              <dd className="font-mono">{value ?? '—'}</dd>
            </div>
          ))}
        </dl>
        <div role="group" className="grid gap-2 border-t pt-3" aria-label={t('connections')}>
          {clients.map(kind => {
            const Icon = icons[kind];
            return (
              <div key={kind} className="flex items-center gap-2">
                <Icon size={14} className="muted" aria-hidden />
                <span>{t(kind)}</span>
                {kind === client && <span className="accent">{t('current')}</span>}
                <span className="ml-auto font-mono" title={t('sessions')}>{state?.clients[kind] ?? '—'}</span>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
