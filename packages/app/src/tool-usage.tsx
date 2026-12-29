import { useEffect, useId, useRef, useState } from 'react';
import { Cpu, MemoryStick } from 'lucide-react';
import { watchUsage } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ClientKind, DesktopUsage } from '@twist/types';
import { summary } from './service-summary';

declare global {
  interface Window { twistUsage?: (pid: number) => Promise<DesktopUsage | null> }
}

const cpuText = (value?: number) => value === undefined ? '—' : value.toFixed(1) + '%';

export function ToolMeter({ client }: { client: ClientKind }) {
  const { t } = useLocale();
  const panelId = useId();
  const panel = useRef<HTMLElement>(null);
  const [sample, setSample] = useState<DesktopUsage & { full: boolean }>();
  useEffect(() => {
    let sequence = 0;
    let expiry: number | undefined;
    const off = watchUsage(async service => {
      const id = ++sequence;
      window.clearTimeout(expiry);
      if (!service || !service.bytes || Date.now() - service.at > 9000) return setSample(undefined);
      expiry = window.setTimeout(() => { sequence++; setSample(undefined); }, 9000);
      const app = client === 'desktop' ? await window.twistUsage?.(service.pid).catch(() => null) : null;
      if (sequence !== id) return;
      const cpu = !app ? service.cpu : service.cpu !== undefined && app.cpu !== undefined ? app.cpu + service.cpu : undefined;
      const processes = [...(app?.processes ?? []), { ...service, type: 'Local' }];
      processes.sort((a, b) => b.bytes - a.bytes);
      setSample({ cpu, bytes: service.bytes + (app?.bytes ?? 0), full: !!app, processes });
    });
    return () => { sequence++; off(); window.clearTimeout(expiry); };
  }, [client]);
  if (!sample) return null;
  const label = t('resourceUsage');
  const cpu = cpuText(sample.cpu);
  const memory = Math.round(sample.bytes / 1048576) + ' MiB';
  return <div {...summary(panel)}>
    <button type="button" className="tool-usage service-trigger max-w-full rounded py-1 tabular-nums"
      aria-controls={panelId} aria-label={label + ' · CPU ' + cpu + ' · ' + memory} aria-describedby={panelId + '-scope'}
      onFocus={() => panel.current?.showPopover()} onClick={() => panel.current?.showPopover()}>
      {!sample.full && <span>{t('serviceOnly')}</span>}
      <Cpu size={13} aria-hidden /><span>{cpu}</span>
      <MemoryStick size={13} aria-hidden /><span>{memory}</span>
    </button>
    <section ref={panel} id={panelId} popover="auto" className="service-popover usage-popover popup panel custom-scrollbar tabular-nums"
      aria-label={label}>
      <div className="flex items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Cpu className="accent" size={16} aria-hidden />{label}</h2>
        <span className="ml-auto">{cpu}</span><MemoryStick className="muted" size={14} aria-hidden /><strong>{memory}</strong>
      </div>
      <table>
        <thead><tr><th>{t('usageProcess')}</th><th>PID</th><th>CPU</th><th>{t('memory')}</th></tr></thead>
        <tbody>{sample.processes.map(row => <tr key={row.pid}>
          <td>{row.type === 'Local' ? t('local') : row.type === 'Utility' && row.name
            ? row.name : t('processType' + row.type.replaceAll(' ', ''))}</td>
          <td className="muted">{row.pid}</td>
          <td>{cpuText(row.cpu)}</td>
          <td>
            {(row.bytes / 1048576).toFixed(1)} MiB
            <div className="memory-track" aria-hidden>
              <div className="memory-share" style={{ width: row.bytes / sample.bytes * 100 + '%' }} />
            </div>
          </td>
        </tr>)}</tbody>
      </table>
      <p id={panelId + '-scope'} className="muted text-xs leading-relaxed">{t(sample.full ? 'toolUsage' : 'serviceUsage')}</p>
    </section>
  </div>;
}
