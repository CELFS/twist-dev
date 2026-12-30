import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { loopback } from '@twist/core';
import { noLinks, ProjectError } from './directories.ts';
import { openTarget } from './platform.ts';
import { safePath, sensitive, type Checkout } from './git/changes.mjs';

const types = new Map(Object.entries({
  '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
}));

export async function asset(project: Pick<Checkout, 'path' | 'verify'>, page: string | null, path: string) {
  const type = types.get(extname(path).toLowerCase());
  if (!type || (page === null && !type.startsWith('image/')) || (type === 'text/html' && path !== page) || !safePath(path) || sensitive(path) ||
    path.split('/').some(part => part.startsWith('.') || part === 'node_modules')) throw new ProjectError('protectedFile');
  await project.verify();
  const target = join(project.path, path);
  if (await realpath(target) !== target) throw new ProjectError('protectedFile');
  const file = await open(target, constants.O_RDONLY | constants.O_NONBLOCK | noLinks);
  try {
    const stat = await file.stat({ bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.size > 8388608n) throw new ProjectError('protectedFile');
    const data = Buffer.alloc(Number(stat.size));
    let offset = 0;
    while (offset < data.length) {
      const read = await file.read(data, offset, data.length - offset, offset);
      if (!read.bytesRead) throw new ProjectError('diskChanged');
      offset += read.bytesRead;
    }
    await project.verify();
    const current = await lstat(target, { bigint: true });
    if (stat.ino !== current.ino || stat.dev !== current.dev || stat.ctimeNs !== current.ctimeNs ||
      await realpath(target) !== target || (type.startsWith('text/') && data.includes(0))) throw new ProjectError('protectedFile');
    return { data, type };
  } finally { await file.close(); }
}

export function previewPath(host: string, prefix: string, request: {
  method?: string; headers: { host?: string; origin?: string }; url?: string;
}) {
  if (request.method !== 'GET' || request.headers.host !== host ||
    (request.headers.origin && request.headers.origin !== 'null' && request.headers.origin !== 'http://' + host) ||
    !request.url?.startsWith(prefix)) throw new ProjectError('protectedFile');
  const path = request.url.slice(prefix.length).split('?')[0]!;
  if (/%2f|%5c/i.test(path)) throw new ProjectError('protectedFile');
  const relative = decodeURIComponent(path);
  if (!safePath(relative)) throw new ProjectError('protectedFile');
  return relative;
}

export function htmlPreviews() {
  const openPages = new Set<Server>();
  const reads = new Set<Promise<unknown>>();
  return {
    async close() {
      await Promise.all([...openPages].map(instance => new Promise<void>(resolve => {
        instance.close(() => resolve());
        instance.closeAllConnections();
      })));
      await Promise.allSettled(reads);
    },
    async launch(project: Checkout, page: string) {
      if (!/\.html?$/i.test(page)) throw new ProjectError('invalidRequest');
      if (openPages.size >= 8) throw new ProjectError('previewBusy');
      const prefix = '/' + randomBytes(24).toString('hex') + '/';
      let host = '';
      let active = 0;
      const server = createServer(async (request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Referrer-Policy', 'no-referrer');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        response.setHeader('Content-Security-Policy', "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline'; " +
          "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        if (active >= 12) return response.writeHead(429).end();
        active++;
        try {
          const path = previewPath(host, prefix, request);
          const read = asset(project, page, path);
          reads.add(read);
          const { data, type } = await read.finally(() => reads.delete(read));
          if (request.headers.origin === 'null') response.setHeader('Access-Control-Allow-Origin', 'null');
          response.writeHead(200, { 'Content-Type': type }).end(data);
        } catch { response.writeHead(404).end(); }
        finally { active--; }
      });
      openPages.add(server);
      try {
        await asset(project, page, page);
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, loopback, resolve);
        });
        const address = server.address();
        if (!address || typeof address === 'string') throw new ProjectError('previewBusy');
        host = loopback + ':' + address.port;
        const timer = setTimeout(() => server.close(), 15 * 60 * 1000).unref();
        server.once('close', () => { clearTimeout(timer); openPages.delete(server); });
        await openTarget('http://' + host + prefix + page.split('/').map(encodeURIComponent).join('/'));
        return {};
      } catch (error) {
        openPages.delete(server);
        server.close();
        throw error;
      }
    },
  };
}
