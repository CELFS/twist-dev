import { useEffect, useState } from 'react';
import { Cpu, MemoryStick } from 'lucide-react';
import { watchUsage } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ClientKind, ToolUsage } from '@twist/types';

declare global {
  interface Window { twistUsage?: (pid: number) => Promise<ToolUsage | null> }
}

export function ToolMeter({ client }: { client: ClientKind }) {
  const { t } = useLocale();
  const [sample, setSample] = useState<(ToolUsage & { full: boolean })>();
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
      setSample({ cpu, bytes: service.bytes + (app?.bytes ?? 0), full: !!app });
    });
    return () => { sequence++; off(); window.clearTimeout(expiry); };
  }, [client]);
  if (!sample) return null;
  const label = t(sample.full ? 'toolUsage' : 'serviceUsage');
  const cpu = sample.cpu === undefined ? '—' : sample.cpu.toFixed(1) + '%';
  const memory = Math.round(sample.bytes / 1048576) + ' MiB';
  return <span className="tool-usage muted tabular-nums" tabIndex={0}
    title={label + ' · CPU ' + cpu + ' · ' + memory} aria-label={label + ' · CPU ' + cpu + ' · ' + memory}>
    {!sample.full && <span>{t('serviceOnly')}</span>}
    <Cpu size={13} aria-hidden /><span>{cpu}</span>
    <MemoryStick size={13} aria-hidden /><span>{memory}</span>
  </span>;
}
