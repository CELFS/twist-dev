import { createRequire } from 'node:module';
import type { SessionUsage, TerminalSession } from '@twist/types';
import { ProjectError } from './directories.ts';
import { windowsJobs, type WindowsProcess } from './windows-jobs.ts';

type Row = [pid: number, parent: number, session: number, birth: number];
const native: {
  processBirth(pid: number): number | undefined;
  processTable(): Row[];
  processUsage(pid: number, birth: number): { name: string; bytes: number; seconds: number } | undefined;
} | undefined = process.platform === 'darwin' ?
  createRequire(import.meta.url)('../dist/prebuilds/darwin-' + process.arch + '/pty.node') : undefined;

// Each macOS PTY starts a new POSIX session. Job control can create many groups
// within it, and children may outlive both the foreground command and the PTY.
export function terminalProcesses() {
  const trees = new Map<TerminalSession, { ids: Map<number, number>; sessions: Set<number> }>();
  function register(info: TerminalSession, pid: number) {
    const birth = native?.processBirth(pid);
    if (birth !== undefined) trees.set(info, { ids: new Map([[pid, birth]]), sessions: new Set([pid]) });
  }

  type Visitor = (info: TerminalSession, pid: number, parent: number, birth: number, sample?: WindowsProcess) => void;
  function members(target?: string, visit?: Visitor, installs?: Map<TerminalSession, number>) {
    const result = new Map<number, number>();
    if (windowsJobs) {
      if (visit) windowsJobs.visit((info, row) => {
        if (!result.has(row.pid)) visit(info, row.pid, row.parent, row.birth, row);
        result.set(row.pid, row.birth);
      });
      else windowsJobs.active(target);
      return result;
    }
    if ((!trees.size && !installs?.size) || !native) return result;
    const rows = native.processTable();
    const table = new Map(rows.map(row => [row[0], row]));
    // Metering must never add a process to the shutdown set.
    const sources = visit ? new Map(trees) : trees;
    if (installs) for (const [info, pid] of installs) {
      const root = table.get(pid);
      if (root?.[1] === process.pid) sources.set(info, { ids: new Map([[pid, root[3]]]), sessions: new Set() });
    }
    for (const [info, known] of sources) {
      if (target && target !== info.id) continue;
      const live = new Map<number, number>();
      const sessions = new Set<number>();
      for (const [pid, birth] of known.ids) {
        const row = table.get(pid);
        if (row?.[3] === birth) live.set(pid, birth);
      }
      for (const [pid, , session, birth] of rows) {
        // A surviving session retains its ID after its leader is reaped.
        if (known.sessions.has(session) && (!table.has(session) || live.has(session))) {
          sessions.add(session);
          live.set(pid, birth);
        }
      }
      // Include descendants that started a separate session while still attached.
      for (let size = -1; size !== live.size;) {
        size = live.size;
        for (const [pid, parent, , birth] of rows) {
          const started = live.get(parent);
          if (started !== undefined && birth >= started) live.set(pid, birth);
        }
      }
      for (const pid of live.keys()) if (table.get(pid)?.[2] === pid) sessions.add(pid);
      if (!visit) {
        if (live.size) trees.set(info, { ids: live, sessions });
        else trees.delete(info);
      }
      for (const [pid, birth] of live) {
        if (!result.has(pid)) visit?.(info, pid, table.get(pid)![1], birth);
        result.set(pid, birth);
      }
    }
    return result;
  }

  let previous = new Map<number, { birth: number; seconds: number; at: number }>();
  function usage(installs: Map<TerminalSession, number>, at: number) {
    if (!native && !windowsJobs) return;
    const groups = new Map<TerminalSession, SessionUsage>();
    const current: typeof previous = new Map();
    try {
      members(undefined, (info, pid, parent, birth, row) => {
        const sample = row ?? native?.processUsage(pid, birth);
        if (!sample) return;
        const { name, seconds, bytes } = sample;
        const last = previous.get(pid);
        const cpu = last?.birth === birth && at > last.at && at - last.at < 10000 && seconds >= last.seconds
          ? (seconds - last.seconds) * 100000 / (at - last.at) : undefined;
        current.set(pid, { birth, seconds, at });
        const group: SessionUsage = groups.get(info) ?? {
          number: info.number, project: info.project, name: info.name, service: info.service,
          install: info.install, processes: [],
        } satisfies SessionUsage;
        group.processes.push({ pid, parent, type: 'Command', name, bytes, cpu });
        groups.set(info, group);
      }, installs);
      return [...groups.values()];
    } catch {
      // A partial OS enumeration cannot be reported as zero resource usage.
      return undefined;
    } finally { previous = current; }
  }

  return {
    register, usage,
    retire(id: string) {
      // Forget dead sessions promptly, before a later process can recycle the ID.
      try { members(id); } catch { /* Keep the recorded identities for shutdown verification. */ }
    },
    remaining() {
      if (windowsJobs) return windowsJobs.active();
      members();
      return [...trees.keys()];
    },
    force(target?: string) {
      if (windowsJobs) return windowsJobs.stop(target);
      if (!native) throw new ProjectError('terminalStillRunning');
      for (const [pid, birth] of members(target)) {
        if (native.processBirth(pid) !== birth) continue;
        try { process.kill(pid, 'SIGKILL'); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        }
      }
    },
    alive: (target?: string) => windowsJobs ? windowsJobs.active(target).length > 0 : members(target).size > 0,
  };
}
