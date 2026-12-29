import type { ProcessMetric } from 'electron';
import type { DesktopUsage, ProcessUsage } from '@twist/core';

// Use cumulative seconds so the service and Electron both use 100% per logical core.
export function appMeter(read: () => ProcessMetric[]) {
  let last: { at: number; seconds: Map<string, number>; result: DesktopUsage; exclude: number } | undefined;
  return (exclude: number, at = performance.now()) => {
    if (last && last.exclude === exclude && at - last.at < 500) return last.result;
    const seconds = new Map<string, number>();
    const seen = new Set<number>();
    const processes: ProcessUsage[] = [];
    let bytes = 0, delta = 0;
    const comparable = !!last && last.exclude === exclude && at > last.at && at - last.at < 10000;
    let ready = comparable;
    for (const row of read()) {
      if (row.pid === exclude || seen.has(row.pid)) continue;
      seen.add(row.pid);
      const key = row.pid + '/' + row.creationTime;
      const time = row.cpu.cumulativeCPUUsage;
      const size = row.memory.workingSetSize;
      if (!Number.isFinite(size) || size <= 0) return null;
      const entry: ProcessUsage = {
        pid: row.pid, type: row.type, name: row.name, bytes: size * 1024,
      };
      processes.push(entry);
      bytes += entry.bytes;
      if (time === undefined || !Number.isFinite(time)) { ready = false; continue; }
      seconds.set(key, time);
      const prior = last?.seconds.get(key);
      if (prior === undefined || prior > time) ready = false;
      else {
        delta += time - prior;
        if (comparable && last) entry.cpu = (time - prior) * 100000 / (at - last.at);
      }
    }
    if (!bytes) return null;
    const result = { processes, bytes, cpu: ready && last ? delta * 100000 / (at - last.at) : undefined };
    last = { at, seconds, result, exclude };
    return result;
  };
}
