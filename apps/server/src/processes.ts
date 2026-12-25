import { spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { servicePort, webPort } from '@twist/core';
import type { Project } from '@twist/types';
import { plainFile, ProjectError, run } from './directories.ts';
import { processLogs } from './logs.ts';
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

async function listener(path: string, port: number, group?: number) {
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
    const owner = await listener(path, lock.port);
    if (owner && owner.pid === lock.pid) {
      const scheme = String(lock.appUrl).startsWith('https:') ? 'https' : 'http';
      return { ...owner, url: scheme + '://localhost:' + lock.port };
    }
  } catch {
    // A development server may be writing or removing its lock.
  }
}

interface Job {
  child: ChildProcess;
  install: boolean;
  stopping: boolean;
  done: Promise<void>;
}

type Status = Pick<Project, 'state' | 'pid' | 'memory' | 'url' | 'task'>;

export function processes(changed: () => void) {
  const logs = processLogs();
  const jobs = new Map<number, Job>();
  const failed = new Set<number>();
  const tasks = new Map<number, Project['task']>();
  let closing = false;

  async function status(entry: Entry): Promise<Status> {
    const { id, path, port } = entry;
    const job = jobs.get(id);
    if (job?.stopping) return { state: 'stopping' };
    if (job?.install) return { state: 'installing' };
    const task = tasks.get(id);
    if (!port) return { state: 'off', task };
    if (!job && !entry.script) {
      const other = await external(path);
      if (other) return { state: 'external', ...other, task };
    }
    if (await listening(port)) {
      const owner = await listener(path, port, job?.child.pid).catch(() => undefined);
      if (owner) return { state: job ? 'running' : 'external', ...owner, url: 'http://localhost:' + port, task };
      return { state: 'occupied', task };
    }
    return { state: job ? 'starting' : failed.has(id) ? 'failed' : 'stopped', task };
  }

  function start(entry: Entry, install: boolean) {
    const { id, manager, script, path, port } = entry;
    if (closing || jobs.has(id)) throw new ProjectError('busy');
    const [tool, args]: [string, string[]] = install ? ['pnpm', ['install', '--frozen-lockfile']] :
      script ? [manager, ['run', script]] :
        [process.execPath, [join(path, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', 'localhost', '--port', String(port)]];
    const child = spawn(tool, args, { cwd: path, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    logs.capture(id, child);
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    const job = { child, install, stopping: false, done: promise };
    tasks.delete(id);
    failed.delete(id);
    jobs.set(id, job);
    function finish(success: boolean) {
      if (jobs.get(id) !== job) return;
      jobs.delete(id);
      if (install) tasks.set(id, success ? 'installed' : 'installFailed');
      else if (!job.stopping) failed.add(id);
      resolve();
      changed();
    }
    child.once('error', () => finish(false));
    child.once('exit', code => finish(code === 0));
    changed();
  }

  async function stop(id: number) {
    const job = jobs.get(id);
    if (!job) throw new ProjectError('outdated');
    if (job.stopping) return job.done;
    job.stopping = true;
    changed();
    // Only signal the detached process group created by this service.
    const pid = job.child.pid;
    if (!pid) return job.done;
    function signal(name: NodeJS.Signals | 0) {
      try { process.kill(-pid!, name); return true; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
        throw error;
      }
    }
    signal('SIGTERM');
    for (let i = 0; i < 40 && signal(0); i++) await wait(50);
    if (signal(0)) signal('SIGKILL');
    await job.done;
  }

  return {
    status, start, stop, logs,
    active: (id: number) => jobs.has(id),
    busy: () => jobs.size > 0,
    async close() {
      closing = true;
      await Promise.all([...jobs.keys()].map(stop));
      logs.retain(new Set());
    },
  };
}
