import { createRequire } from 'node:module';
import type { TerminalSession } from '@twist/types';
import { ProjectError } from './directories.ts';

type Row = [pid: number, parent: number, session: number, birth: number];
const native: {
  processBirth(pid: number): number | undefined;
  processTable(): Row[];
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

  function members(target?: string) {
    const result = new Map<number, number>();
    if (!trees.size || !native) return result;
    const rows = native.processTable();
    const table = new Map(rows.map(row => [row[0], row]));
    for (const [info, known] of trees) {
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
      if (live.size) trees.set(info, { ids: live, sessions });
      else trees.delete(info);
      for (const [pid, birth] of live) result.set(pid, birth);
    }
    return result;
  }

  return {
    register,
    retire(id: string) {
      // Forget dead sessions promptly, before a later process can recycle the ID.
      try { members(id); } catch { /* Keep the recorded identities for shutdown verification. */ }
    },
    remaining() {
      members();
      return [...trees.keys()];
    },
    force(target?: string) {
      if (!native) throw new ProjectError('terminalStillRunning');
      for (const [pid, birth] of members(target)) {
        if (native.processBirth(pid) !== birth) continue;
        try { process.kill(pid, 'SIGKILL'); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        }
      }
    },
    alive: (target?: string) => members(target).size > 0,
  };
}
