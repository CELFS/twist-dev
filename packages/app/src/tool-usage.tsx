import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Cpu, MemoryStick } from 'lucide-react';
import { showUsageTree, watchUsage } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ClientKind, DesktopUsage, ProcessUsage, Project, SessionUsage, ToolUsage } from '@twist/types';
import { summary } from './service-summary';

declare global {
  interface Window { twistUsage?: (pid: number) => Promise<DesktopUsage | null> }
}

const cpuText = (value?: number) => value === undefined ? '—' : value.toFixed(1) + '%';

type Sample = DesktopUsage & { full: boolean; sessions?: SessionUsage[] };
type Row = ToolUsage & { key: string; label: string; pid?: number; children: Row[] };

function sum(rows: ToolUsage[]): ToolUsage {
  let bytes = 0;
  let cpu: number | undefined = 0;
  for (const row of rows) {
    bytes += row.bytes;
    cpu = cpu === undefined || row.cpu === undefined ? undefined : cpu + row.cpu;
  }
  return { bytes, cpu };
}

function group(key: string, label: string, children: Row[]): Row {
  children.sort((a, b) => b.bytes - a.bytes);
  return { key, label, children, ...sum(children) };
}

function tree(sample: Sample, projects: Project[], t: (key: string) => string) {
  const seen = new Set<number>();
  function leaf(row: ProcessUsage): Row {
    seen.add(row.pid);
    const label = row.type === 'Local' ? t('local') : row.name && ['Command', 'Utility'].includes(row.type)
      ? row.name : t('processType' + row.type.replaceAll(' ', ''));
    return { key: 'pid-' + row.pid, label, pid: row.pid, bytes: row.bytes, cpu: row.cpu, children: [] };
  }
  const tool = group('tool', sample.full ? 'Twist Dev' : t('local'), sample.processes.map(leaf));
  const services: Row[] = [], shells: Row[] = [];
  for (const session of sample.sessions ?? []) {
    const rows = new Map<number, Row>();
    for (const row of session.processes) if (!seen.has(row.pid)) rows.set(row.pid, leaf(row));
    if (!rows.size) continue;
    const roots: Row[] = [];
    for (const row of session.processes) {
      const node = rows.get(row.pid);
      if (node) (rows.get(row.parent)?.children ?? roots).push(node);
    }
    const project = projects.find(p => p.id === session.project);
    const label = ['#' + session.number, session.name, project?.name, session.install && t('installing')].filter(Boolean).join(' ');
    const task = session.service || session.install;
    // PID rows show only that process. Session totals include all descendants once.
    const item = group((task ? 'job-' : 'shell-') + session.number, label, roots);
    Object.assign(item, sum([...rows.values()]));
    (task ? services : shells).push(item);
  }
  const groups = [tool];
  if (services.length) groups.push(group('jobs', t('usageProjects'), services));
  if (shells.length) groups.push(group('shells', t('usageTerminals'), shells));
  return { groups, ...sum(groups) };
}

function UsageRows({ rows, total, level = 0 }: { rows: Row[]; total: number; level?: number }) {
  return <>{rows.map(row => <UsageRow key={row.key} row={row} total={total} level={level} />)}</>;
}

function UsageRow({ row, total, level }: { row: Row; total: number; level: number }) {
  const [open, setOpen] = useState(true);
  const share = row.bytes / total * 100;
  const Arrow = open ? ChevronDown : ChevronRight;
  return <>
    <tr className={row.pid ? '' : 'usage-group'}>
      <td style={{ paddingLeft: Math.min(level, 5) * 12 }}>
        {row.children.length ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="flex items-center gap-1 text-left"><Arrow className="shrink-0" size={13} />{row.label}</button>
          : <span className="pl-4">{row.label}</span>}
      </td>
      <td className="muted">{row.pid}</td>
      <td>{cpuText(row.cpu)}</td>
      <td>{(row.bytes / 1048576).toFixed(1)} MiB
        <div className="memory-track" aria-hidden><div className="memory-share" style={{ width: share + '%' }} /></div>
      </td>
      <td className="muted">{share.toFixed(1)}%</td>
    </tr>
    {open && row.children.length > 0 && <UsageRows rows={row.children} total={total} level={level + 1} />}
  </>;
}

export function ToolMeter({ client, projects }: { client: ClientKind; projects: Project[] }) {
  const { t } = useLocale();
  const panelId = useId();
  const panel = useRef<HTMLElement>(null);
  const [sample, setSample] = useState<Sample>();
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
      const { sessions, ...local } = service;
      const processes = [...(app?.processes ?? []), { ...local, type: 'Local' }];
      processes.sort((a, b) => b.bytes - a.bytes);
      setSample({ cpu, bytes: service.bytes + (app?.bytes ?? 0), full: !!app, processes, sessions });
    });
    return () => { sequence++; off(); window.clearTimeout(expiry); };
  }, [client]);
  const [visible, setVisible] = useState(false);
  const open = visible && !!sample;
  useEffect(() => {
    if (!open) return;
    showUsageTree(true);
    return () => showUsageTree(false);
  }, [open]);
  useEffect(() => { if (!sample) setVisible(false); }, [sample]);
  if (!sample) return null;
  const totals = open ? tree(sample, projects, t) : undefined;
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
      onToggle={event => setVisible(event.currentTarget.matches(':popover-open'))} aria-label={label}>
      {totals && <><div className="flex items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Cpu className="accent" size={16} aria-hidden />{label}</h2>
        <span className="ml-auto">{cpuText(totals.cpu)}</span><MemoryStick className="muted" size={14} aria-hidden />
        <strong>{Math.round(totals.bytes / 1048576)} MiB</strong>
      </div>
      <table>
        <thead><tr><th>{t('usageProcess')}</th><th>PID</th><th>CPU</th><th>{t('memory')}</th><th>{t('usageShare')}</th></tr></thead>
        <tbody><UsageRows rows={totals.groups} total={totals.bytes} /></tbody>
      </table></>}
      <p id={panelId + '-scope'} className="muted text-xs leading-relaxed">
        {t(sample.sessions ? sample.full ? 'usageDesktopTree' : 'usageWebTree' : sample.full ? 'toolUsage' : 'serviceUsage')}
      </p>
    </section>
  </div>;
}
