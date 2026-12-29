import { spawn } from 'node:child_process';
import { windowsJobs } from './windows-jobs.ts';
import { managerCommand, windows } from './platform.ts';
import pty from './pty.ts';
import type { createTerminals } from './terminals.ts';
import { connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { servicePort, webPort } from '@twist/core';
import type { Project } from '@twist/types';
import { plainFile, ProjectError, run } from './directories.ts';
import type { Entry } from './project-store.ts';

export function listening(port: number) {
  return new Promise<boolean>(resolve => {
    const client = connect({ host: 'localhost', port, autoSelectFamily: true });
    function finish(result: boolean) {
      client.destroy();
      resolve(result);
    }
    client.setTimeout(500, () => finish(false));
    client.once('connect', () => finish(true));
    client.once('error', () => finish(false));
  });
}

export async function availablePort(tree: boolean, taken: Set<number>) {
  for (let port = tree ? 3200 : 3101; port <= 65535; port++) {
    if (port === servicePort || port === webPort || taken.has(port) || await listening(port)) continue;
    taken.add(port);
    return port;
  }
  throw new ProjectError('portBusy');
}

async function output(file: string, args: string[]) {
  return (await run(file, args, { timeout: 1300 })).stdout.trim();
}

async function listener(path: string, port: number, group?: number, session?: string, lockPid?: number) {
  if (windowsJobs) return windowsJobs.listener(port, session, lockPid);
  const pid = Number(await output('/usr/sbin/lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-t']));
  if (!Number.isInteger(pid) || pid < 2) return;
  const cwd = await output('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), '-d', 'cwd', '-Fn']);
  if (!cwd.split('\n').includes('n' + path)) return;
  const [pgid, rss] = (await output('/bin/ps', ['-p', String(pid), '-o', 'pgid=,rss='])).split(/\s+/).map(Number);
  if (group !== undefined && pgid !== group) return;
  return { pid, memory: rss ? Math.round(rss / 1024) : undefined };
}

async function external(path: string) {
  try {
    const lock = JSON.parse(await plainFile(join(path, '.next/dev/lock')));
    if (!Number.isInteger(lock.port) || lock.port < 1 || lock.port > 65535) return;
    const owner = await listener(path, lock.port, undefined, undefined, lock.pid);
    if (owner && owner.pid === lock.pid) {
      const scheme = String(lock.appUrl).startsWith('https:') ? 'https' : 'http';
      return { ...owner, url: scheme + '://localhost:' + lock.port };
    }
  } catch {
    // A development server may be writing or removing its lock.
  }
}

interface Job {
  pid?: number;
  session?: string;
  install: boolean;
  stopping: boolean;
  discard?: boolean;
  done: Promise<void>;
}

type Status = Pick<Project, 'state' | 'pid' | 'memory' | 'url' | 'task'>;

export function processes(changed: () => void, terminals: ReturnType<typeof createTerminals>) {
  const jobs = new Map<number, Job>();
  const failed = new Set<number>();
  // A PTY leader may exit before the service listening in its process group.
  const retiring = new Map<number, number>();
  const retiringSessions = new Map<string, number>();
  function groupsAlive() {
    if (windowsJobs) {
      for (const id of retiringSessions.keys()) if (!windowsJobs.retiring(id)) retiringSessions.delete(id);
      return retiringSessions.size > 0;
    }
    for (const group of retiring.keys()) {
      try { process.kill(-group, 0); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') retiring.delete(group); }
    }
    return retiring.size > 0;
  }
  const tasks = new Map<number, Project['task']>();
  let closing = false;

  function retiringProject(id: number) {
    return groupsAlive() && [...retiring.values(), ...retiringSessions.values()].includes(id);
  }

  async function status(entry: Entry): Promise<Status> {
    const { id, path, port } = entry;
    const job = jobs.get(id);
    if (job?.stopping || (!job && retiringProject(id))) return { state: 'stopping' };
    if (job?.install) return { state: 'installing' };
    const task = tasks.get(id);
    if (!port) return { state: 'off', task };
    if (!job && !entry.script) {
      const other = await external(path);
      if (other) return { state: 'external', ...other, task };
    }
    if (await listening(port)) {
      const owner = await listener(path, port, job?.pid, job?.session).catch(() => undefined);
      if (owner) return { state: job ? 'running' : 'external', ...owner, url: 'http://localhost:' + port, task };
      return { state: 'occupied', task };
    }
    return { state: job ? 'starting' : failed.has(id) ? 'failed' : 'stopped', task };
  }

  function start(entry: Entry, install: boolean) {
    const { id, manager, script, path, port } = entry;
    if (closing || jobs.has(id) || retiringProject(id)) throw new ProjectError('busy');
    const [tool, args]: [string, string[]] = install ? managerCommand('pnpm', ['install', '--frozen-lockfile']) :
      script ? managerCommand(manager, ['run', script]) :
        [process.execPath, [join(path, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', 'localhost', '--port', String(port)]];
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    const job: Job = { install, stopping: false, done: promise };
    if (install) {
      const child = spawn(tool, args, { cwd: path, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows, windowsHide: windows });
      job.pid = child.pid;
      job.session = terminals.registerInstall(id, path, child);
      child.once('error', () => finish(false));
      child.once('close', code => finish(code === 0));
    } else {
      let child;
      try { child = pty.spawn(tool, args, { cwd: path, cols: 100, rows: 24, name: 'xterm-256color' }); }
      catch {
        failed.add(id);
        tasks.delete(id);
        changed();
        throw new ProjectError('serviceLaunchFailed');
      }
      job.pid = child.pid;
      const exit = child.onExit(({ exitCode }) => {
        exit.dispose();
        finish(exitCode === 0);
      });
      job.session = terminals.registerService(id, path, child, () => job.stopping, () => !!job.discard);
    }
    tasks.delete(id);
    failed.delete(id);
    jobs.set(id, job);
    function finish(success: boolean) {
      if (jobs.get(id) !== job) return;
      jobs.delete(id);
      // A service can also exit from Ctrl+C or on its own, without going through stop().
      if (job.pid && job.pid > 1) {
        if (windows && job.session) retiringSessions.set(job.session, id);
        else retiring.set(job.pid, id);
        groupsAlive();
      }
      if (install) tasks.set(id, success ? 'installed' : 'installFailed');
      else if (!job.stopping) failed.add(id);
      resolve();
      changed();
    }
    changed();
  }

  async function stop(id: number, restart = false, discard = false) {
    const job = jobs.get(id);
    if (!job) throw new ProjectError('outdated');
    if (job.stopping) throw new ProjectError('busy');
    job.stopping = true;
    job.discard = discard;
    changed();
    // Only signal the detached process group created by this service.
    const pid = job.pid;
    if (!pid) return job.done;
    function signal(name: NodeJS.Signals | 0) {
      try { process.kill(-pid!, name); return true; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
        throw error;
      }
    }
    try {
      if (windowsJobs && job.session) {
        retiringSessions.set(job.session, id);
        if (job.install) windowsJobs.stop(job.session);
        else await terminals.force(job.session);
      } else {
        if (!job.install) retiring.set(pid, id);
        if (restart && job.session) await terminals.force(job.session);
        else signal('SIGTERM');
      }
      for (let i = 0; i < 40 && (jobs.get(id) === job || retiringProject(id)); i++) await wait(50);
      if (jobs.get(id) === job || retiringProject(id)) throw new ProjectError('terminalStillRunning');
    } finally {
      groupsAlive();
      job.stopping = false;
      job.discard = false;
      changed();
    }
  }

  return {
    status, start, stop,
    owns: (id: number, session: string) => jobs.get(id)?.session === session,
    installing: (id: number) => !!jobs.get(id)?.install,
    active: (id: number) => jobs.has(id) || retiringProject(id),
    busy: () => jobs.size > 0 || groupsAlive(),
    retiringProjects() {
      groupsAlive();
      return [...new Set([...retiring.values(), ...retiringSessions.values()])].filter(id => !jobs.get(id)?.stopping);
    },
    installingAny: () => [...jobs.values()].some(job => job.install),
    async drain() {
      if ([...jobs.values()].some(job => job.install)) throw new ProjectError('busy');
      // An acceptance task may already be stopping the same child.
      for (let i = 0; i < 40 && [...jobs.values()].some(job => job.stopping); i++) await wait(50);
      const stopped = await Promise.allSettled([...jobs.keys()].map(id => stop(id)));
      for (let i = 0; i < 40 && groupsAlive(); i++) await wait(50);
      if (stopped.some(result => result.status === 'rejected') || jobs.size || groupsAlive()) {
        throw new ProjectError('terminalStillRunning');
      }
    },
    async close() {
      closing = true;
      await this.drain();
    },
  };
}
