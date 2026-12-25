import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { chmod, lstat, unlink } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { join, relative, resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '../../..');
declare const TWIST_PACKAGED: boolean;
const packaged = typeof TWIST_PACKAGED !== 'undefined' && TWIST_PACKAGED;
export const storage = packaged ? join(homedir(), 'Library', 'Application Support', 'Twist Dev', 'workspace') : join(root, 'local');
// A checkout's absolute path can exceed the macOS Unix socket path limit.
if (packaged) {
  mkdirSync(storage, { recursive: true, mode: 0o700 });
  process.chdir(storage);
}
const socketPath = relative(process.cwd(), join(storage, 'twist-dev.sock'));
export type RunMode = 'development' | 'foreground' | 'background';

async function hasControlSocket() {
  const entry = await lstat(socketPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!entry) return false;
  if (!entry.isSocket()) throw new Error('The local control path is already in use.');
  return true;
}

export async function control(action: 'status' | 'stop'): Promise<RunMode | 'stopped'> {
  if (!await hasControlSocket()) return 'stopped';
  return sendCommand(action);
}

function sendCommand(action: 'status' | 'stop'): Promise<RunMode | 'stopped'> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath,
      method: action === 'stop' ? 'POST' : 'GET',
      path: '/' + action,
      agent: false,
      signal: AbortSignal.timeout(5000),
    }, response => {
      let result = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { result += chunk; });
      response.on('error', reject);
      response.on('end', () => {
        if (response.headers['x-twist-dev'] !== '1' || response.statusCode !== 200) {
          reject(new Error('Unexpected response from the local control socket.'));
        } else if (result === 'foreground' || result === 'background' || result === 'development' || result === 'stopped') {
          resolve(result);
        } else {
          reject(new Error('Unknown local service state.'));
        }
      });
    });
    req.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') resolve('stopped');
      else reject(error);
    });
    req.end();
  });
}

// The public listener must own the service port before it can reclaim a stale socket.
export async function listenForControl(mode: RunMode, shutdown: () => Promise<void>) {
  if (await hasControlSocket()) {
    if (await sendCommand('status') !== 'stopped') {
      throw new Error('The local control path is already in use.');
    }
    await unlink(socketPath);
  }

  // Lifecycle commands stay on the private socket, outside the browser HTTP API.
  const server = createServer((req, res) => {
    res.setHeader('X-Twist-Dev', '1');
    res.setHeader('Connection', 'close');
    if (req.method === 'GET' && req.url === '/status') return res.end(mode);
    if (req.method === 'POST' && req.url === '/stop') {
      void shutdown().then(() => res.end('stopped'), () => res.writeHead(500).end());
      return;
    }
    res.writeHead(404).end();
  });
  server.setTimeout(5000, socket => socket.destroy());
  server.listen(socketPath);
  await once(server, 'listening');
  try {
    await chmod(socketPath, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return server;
}
