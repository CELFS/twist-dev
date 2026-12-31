import { createRequire } from 'node:module';
import type { TerminalSession } from '@twist/types';
import { windows } from './platform.ts';

export type WindowsProcess = { pid: number; parent: number; name: string; birth: number; bytes: number; seconds: number };
type Binding = {
  bindJob(pid: number): object;
  active(job: object): number;
  stopJob(job: object): void;
  members(job: object): WindowsProcess[];
  listener(port: number): number | undefined;
};

function registry(api: Binding) {
  const jobs = new Map<TerminalSession, object>();
  function active(target?: string) {
    const list: TerminalSession[] = [];
    for (const [info, handle] of jobs) {
      if (target && info.id !== target) continue;
      if (api.active(handle)) list.push(info);
      else jobs.delete(info);
    }
    return list;
  }
  return {
    active,
    bind(pid: number) {
      const job = api.bindJob(pid);
      return () => api.stopJob(job);
    },
    register(info: TerminalSession, child: { pid?: number; kill(): void }) {
      if (!child.pid) return;
      try { jobs.set(info, api.bindJob(child.pid)); }
      catch (error) { child.kill(); throw error; }
    },
    retiring(id: string) {
      return active(id).some(info => info.service || info.install);
    },
    count(info: TerminalSession) {
      const handle = jobs.get(info);
      return handle ? api.active(handle) : 0;
    },
    stop(target?: string) {
      for (const info of active(target)) api.stopJob(jobs.get(info)!);
    },
    members(info: TerminalSession) {
      const handle = jobs.get(info);
      return handle ? api.members(handle) : [];
    },
    visit(visit: (info: TerminalSession, row: WindowsProcess) => void) {
      for (const [info, handle] of jobs) for (const row of api.members(handle)) visit(info, row);
    },
    listener(port: number, session?: string, lockPid?: number) {
      const pid = api.listener(port);
      if (!pid) return;
      if (!session) return lockPid === pid ? { pid, memory: undefined } : undefined;
      for (const [info, handle] of jobs) {
        if (!info.service || info.id !== session) continue;
        const owner = api.members(handle).find(row => row.pid === pid);
        if (owner) return { pid, memory: Math.round(owner.bytes / 1048576) };
      }
    },
  };
}

export const windowsJobs = windows ? registry(createRequire(import.meta.url)('../dist/prebuilds/win32-x64/process.node')) : undefined;
