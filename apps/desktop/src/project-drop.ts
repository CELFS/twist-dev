import { lstat, readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { BrowserWindow } from 'electron';

export function enableProjectDrop(window: BrowserWindow, origin: string, build: string) {
  const contents = window.webContents;
  contents.ipc.handle('project-drop', async (event, paths: unknown) => {
    if (event.senderFrame !== contents.mainFrame || new URL(contents.mainFrame.url).origin !== origin ||
        !Array.isArray(paths) || !paths.length || paths.length > 32 ||
        !paths.every(path => typeof path === 'string' && isAbsolute(path))) return null;
    let socketPath: string;
    const headers: Record<string, string> = {};
    if (process.platform === 'win32') {
      const key = await readFile(join(process.env.LOCALAPPDATA!, 'Twist Dev', 'workspace', 'control.key'), 'utf8');
      if (!/^[a-f0-9]{64}$/.test(key)) return null;
      socketPath = '\\\\.\\pipe\\twist-dev-app-' + key.slice(0, 32);
      headers['X-Twist-Control'] = key.slice(32);
    } else {
      socketPath = join(homedir(), 'Library', 'Application Support', 'Twist Dev', 'workspace', 'twist-dev.sock');
      const socket = await lstat(socketPath);
      if (!socket.isSocket() || socket.uid !== process.getuid?.() || (socket.mode & 0o077)) return null;
    }
    const body = JSON.stringify(paths);
    const length = Buffer.byteLength(body);
    if (length > 131072) return null;
    return new Promise(resolve => {
      const req = request({
        socketPath, path: '/project-drop', method: 'POST', agent: false, signal: AbortSignal.timeout(10000),
        headers: { ...headers, 'X-Twist-Build': build, 'Content-Length': length },
      }, response => {
        let data = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { data += chunk; });
        response.on('error', () => resolve(null));
        response.on('end', () => {
          if (response.headers['x-twist-dev'] !== '1' || response.statusCode !== 200) return resolve(null);
          try { resolve(JSON.parse(data)); } catch { resolve(null); }
        });
      });
      req.on('error', () => resolve(null));
      req.end(body);
    });
  });
}
