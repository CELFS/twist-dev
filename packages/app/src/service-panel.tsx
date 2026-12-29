import { ToolMeter } from './tool-usage';
import { useId, useRef, type ComponentProps, type RefObject } from 'react';
import { AppWindow, Globe, Server } from 'lucide-react';
import { clients, loopback } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind, Project, WorkspaceSnapshot } from '@twist/types';

const icons = { web: Globe, desktop: AppWindow };

function summary(panel: RefObject<HTMLElement | null>): ComponentProps<'div'> {
  return {
    className: 'service-summary',
    onPointerEnter: e => { if (e.pointerType === 'mouse') panel.current?.showPopover(); },
    onPointerLeave: e => { if (e.pointerType === 'mouse' && !e.currentTarget.matches(':focus-within')) panel.current?.hidePopover(); },
    onBlur: e => { if (!e.currentTarget.contains(e.relatedTarget)) panel.current?.hidePopover(); },
  };
}

export function ServicePanel({ client, state, status, showOutput }: {
  client: ClientKind; state?: WorkspaceSnapshot; status: string; showOutput: (project: Project) => void;
}) {
  const { t } = useLocale();
  const id = useId();
  const runtime = state?.runtime;
  const overview = useRef<HTMLElement>(null);
  const local = useRef<HTMLElement>(null);
  const services = state?.projects.filter(p => p.port || p.managed || p.state === 'external') ?? [];
  const running = services.filter(p => p.state === 'running' || p.state === 'external');
  const label = state ? t('runningServices', { count: running.length }) : status;
  const details = {
    host: runtime && `${loopback}:${runtime.port}`,
    platform: runtime && `${runtime.platform} · ${runtime.arch}`,
    runtime: runtime?.node,
  };

  return (
    <>
      <span id={id + '-status'} className="sr-only" role="status">{status}</span>
      <div className="ml-auto min-w-0">{state && <ToolMeter client={client} />}</div>
      <div {...summary(overview)}>
        <button type="button" className="service-trigger flex items-center gap-1 px-1 py-1 rounded" aria-label={label}
          aria-controls={id + '-services'} onFocus={() => overview.current?.showPopover()} onClick={() => overview.current?.showPopover()}>
          <Server size={14} aria-hidden />{state ? running.length : '—'}
        </button>
        <section ref={overview} id={id + '-services'} popover="auto" className="service-popover popup panel custom-scrollbar"
          aria-label={label}>
          <strong>{label}</strong>
          {services.map(p => <div key={p.id} className="flex items-center gap-2 py-1" title={p.path}>
            <span className="truncate">{p.name}</span>
            <span className="ml-auto muted shrink-0">{p.port && ':' + (p.url ? new URL(p.url).port || p.port : p.port)}</span>
            <button type="button" className={'status-action ' + (p.state === 'running' || p.state === 'external' ? 'accent' : 'muted')}
              title={t('showOutput')} onClick={() => { overview.current?.hidePopover(); showOutput(p); }}>{t(p.state)}</button>
          </div>)}
        </section>
      </div>
      <div {...summary(local)}>
        <button type="button" className="service-trigger flex items-center gap-3 rounded pl-2 py-1"
          aria-controls={id} aria-describedby={id + '-status'}
          onFocus={() => local.current?.showPopover()} onClick={() => local.current?.showPopover()}>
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
        <section ref={local} id={id} popover="auto" className="service-popover popup panel custom-scrollbar" aria-label={t('local')}>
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
      </div>
    </>
  );
}
