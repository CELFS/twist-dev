import { randomBytes } from 'node:crypto';
import { isMainThread } from 'node:worker_threads';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { chmod, lstat, unlink, writeFile } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { createServer, request } from 'node:http';
import { join, relative, resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '../../..');
declare const TWIST_PACKAGED: boolean;
export const packaged = typeof TWIST_PACKAGED !== 'undefined' && TWIST_PACKAGED;
export const buildId: string | undefined = packaged
  ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build : undefined;
const windows = process.platform === 'win32';
const data = windows ? process.env.LOCALAPPDATA! : join(homedir(), 'Library', 'Application Support');
export const storage = packaged ? join(data, 'Twist Dev', 'workspace') : join(root, 'local');
// A checkout's absolute path can exceed the macOS Unix socket path limit.
if (packaged && isMainThread) {
  mkdirSync(storage, { recursive: true, mode: 0o700 });
  process.chdir(storage);
}
const socketPath = relative(process.cwd(), join(storage, 'twist-dev.sock'));
const pipeFile = join(storage, 'control.key');
const pipe = '\\\\.\\pipe\\twist-dev-' + (packaged ? 'app-' : 'dev-');
function controlKey() {
  const key = readFileSync(pipeFile, 'utf8');
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid control key');
  return key;
}
export type RunMode = 'development' | 'foreground' | 'background';

async function hasControlSocket() {
  const entry = await lstat(socketPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!entry) return false;
  if (!entry.isSocket()) throw new Error('The local control path is already in use.');
  return true;
}

type RestartResult = `details:${string}` | 'busy' | 'sessions' | 'idle' | 'clients' | 'handoff' | 'work' | 'drafts';
type Result = RunMode | 'shared' | 'stopped' | 'legacy' | RestartResult;
type Command = 'status' | 'stop' | 'activate' | 'restart' | 'desktop-close' | 'confirm-close';
// Allow the bounded request drain, idle shell checks and service shutdown to finish.
const stopTimeout = 28000;
export async function control(action: Command): Promise<Result> {
  if (!windows && !await hasControlSocket()) return action === 'restart' ? 'busy' : 'stopped';
  return sendCommand(action);
}

export function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

async function waitForExit(pid: number): Promise<Result> {
  if (!Number.isSafeInteger(pid) || pid <= 1) return 'busy';
  for (let i = 0; i < 80; i++) {
    if (!alive(pid)) return 'stopped';
    await wait(50);
  }
  throw new Error('Local service did not exit in time.');
}

function sendCommand(action: Command): Promise<Result> {
  const closing = action === 'desktop-close' || action === 'confirm-close';
  const restarting = action === 'restart';
  return new Promise((resolve, reject) => {
    let key: string | undefined;
    try { if (windows) key = controlKey(); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return resolve(restarting ? 'busy' : 'stopped');
      return reject(error);
    }
    const req = request({
      socketPath: key ? pipe + key.slice(0, 32) : socketPath,
      method: action === 'status' ? 'GET' : 'POST',
      headers: { ...(key && { 'X-Twist-Control': key.slice(32) }),
        ...(action !== 'status' && action !== 'stop' && buildId && {
        'X-Twist-Build': buildId,
        ...(process.argv[3] === '--desktop' ? { 'X-Twist-Desktop': process.ppid } : {}),
        }) },
      path: '/' + action,
      agent: false,
      signal: AbortSignal.timeout(closing || restarting || action === 'stop' ? stopTimeout : 5000),
    }, response => {
      let result = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { result += chunk; });
      response.on('error', reject);
      response.on('end', () => {
        if (action === 'activate' && response.headers['x-twist-dev'] === '1' && response.statusCode === 404) {
          resolve('legacy');
        } else if (response.headers['x-twist-dev'] !== '1' || response.statusCode !== 200) {
          reject(new Error('Unexpected response from the local control socket.'));
        } else if ((closing || restarting || action === 'stop' && response.headers['x-twist-pid']) && result === 'stopped') {
          resolve(waitForExit(Number(response.headers['x-twist-pid'])));
        } else if (closing && result === 'shared') {
          resolve('shared');
        } else if ((closing || restarting) &&
          (result.startsWith('details:') || result === 'idle' || result === 'sessions' || result === 'clients' || result === 'work' || result === 'drafts' || result === 'handoff')) {
          resolve(result as RestartResult);
        } else if (result === 'foreground' || result === 'background' || result === 'development' ||
          result === 'stopped' || result === 'busy') {
          resolve(result);
        } else {
          reject(new Error('Unknown local service state.'));
        }
      });
    });
    req.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') {
        resolve(restarting ? 'busy' : 'stopped');
      } else reject(error);
    });
    req.end();
  });
}

// The public listener must own the service port before it can reclaim a stale socket.
export async function listenForControl(mode: RunMode, shutdown: () => Promise<void>,
  requestStop: () => Promise<boolean>,
  activate?: (build: string, desktop?: number) => 'reuse' | 'busy' | 'replace',
  restart?: (desktop: number) => Promise<RestartResult | 'ready'>,
  selectDropped?: (paths: unknown) => Promise<unknown>,
  closeDesktop?: (desktop: number, confirmed: boolean) => Promise<RestartResult | 'shared' | 'ready'>) {
  if (!windows && await hasControlSocket()) {
    if (await sendCommand('status') !== 'stopped') {
      throw new Error('The local control path is already in use.');
    }
    await unlink(socketPath);
  }

  // Lifecycle commands stay on the private socket, outside the browser HTTP API.
  const incomplete = new Set<Socket>();
  // A per-launch pipe name and a separate proof held in the user's local profile.
  const key = windows ? randomBytes(32).toString('hex') : undefined;
  const server = createServer((req, res) => {
    if (key && req.headers['x-twist-control'] !== key.slice(32)) return res.writeHead(403).end();
    incomplete.delete(req.socket);
    res.setHeader('X-Twist-Dev', '1');
    res.setHeader('Connection', 'close');
    const pid = Number(req.headers['x-twist-desktop']);
    const desktop = Number.isSafeInteger(pid) && pid > 1 ? pid : undefined;
    if (req.method === 'POST' && (req.url === '/desktop-close' || req.url === '/confirm-close')) {
      if (!desktop || !buildId || req.headers['x-twist-build'] !== buildId) return res.end('busy');
      if (!closeDesktop || mode !== 'background') return res.end('shared');
      req.setTimeout(stopTimeout);
      res.setHeader('X-Twist-Pid', process.pid);
      void closeDesktop(desktop, req.url === '/confirm-close').then(async result => {
        if (result !== 'ready') return res.end(result);
        await shutdown();
        res.end('stopped');
      }).catch(() => res.writeHead(500).end());
      return;
    }
    if (req.method === 'POST' && req.url === '/project-drop' && selectDropped && mode === 'background') {
      if (!buildId || req.headers['x-twist-build'] !== buildId) return res.writeHead(403).end();
      incomplete.add(req.socket);
      const length = Number(req.headers['content-length']);
      if (!(length > 0 && length <= 131072)) return res.writeHead(413).end();
      req.setEncoding('utf8');
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('error', () => res.destroy());
      req.on('end', async () => {
        incomplete.delete(req.socket);
        try { res.end(JSON.stringify(await selectDropped(JSON.parse(body)))); }
        catch { res.writeHead(400).end(); }
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/status') return res.end(mode);
    if (req.method === 'POST' && req.url === '/restart') {
      if (!restart || !desktop || !buildId || req.headers['x-twist-build'] !== buildId) return res.end('busy');
      req.setTimeout(stopTimeout);
      res.setHeader('X-Twist-Pid', process.pid);
      void restart(desktop).then(async result => {
        if (result !== 'ready') return res.end(result);
        await shutdown();
        res.end('stopped');
      }).catch(() => res.writeHead(500).end());
      return;
    }
    if (req.method === 'POST' && req.url === '/activate' && activate) {
      const id = req.headers['x-twist-build'];
      if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) return res.writeHead(400).end();
      const result = activate(id, desktop);
      if (result !== 'replace') return res.end(result === 'reuse' ? mode : 'busy');
      // Check and stop in the owner process, with no gap for a new session to start.
      void shutdown().then(() => res.end('stopped'), () => res.writeHead(500).end());
      return;
    }
    if (req.method === 'POST' && req.url === '/stop') {
      req.setTimeout(stopTimeout);
      res.setHeader('X-Twist-Pid', process.pid);
      void requestStop().then(stopped => res.end(stopped ? 'stopped' : 'busy'), () => res.writeHead(500).end());
      return;
    }
    res.writeHead(404).end();
  });
  server.on('connection', socket => {
    incomplete.add(socket);
    socket.once('close', () => incomplete.delete(socket));
  });
  server.setTimeout(5000, socket => socket.destroy());
  server.listen(key ? pipe + key.slice(0, 32) : socketPath);
  await once(server, 'listening');
  try {
    if (key) await writeFile(pipeFile, key);
    else await chmod(socketPath, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return {
    close() {
      // The stop response still needs its socket until shutdown completes.
      server.close();
      for (const socket of incomplete) socket.destroy();
    },
  };
}
