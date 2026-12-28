// From the workspace root, use pnpm dev for development or pnpm start after pnpm build.
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import serveStatic from '@fastify/static';
import { loopback, servicePort, serviceOrigin, webOrigin } from '@twist/core';
import { createService } from './service.ts';
import { alive, buildId, listenForControl, root, storage } from './control.ts';

const dev = process.argv.includes('--dev');
const mode = dev ? 'development' : process.argv.includes('--background') ? 'background' : 'foreground';

async function start() {
  const assets = join(root, 'apps/web/dist');
  if (!dev) await access(join(assets, 'index.html'));
  await mkdir(storage, { recursive: true, mode: 0o700 });
  const managed = mode === 'background' && !!buildId;
  let idle: NodeJS.Timeout | undefined;
  let launching = false;
  let retiring = false;
  let owner: number | undefined;
  let detached = false;
  const owned = managed && process.argv.includes('--desktop');
  const { app, openStorage, busy, prepareUpdate, prepareClose, selectDropped } = await createService(join(storage, 'twist.sqlite'), dev, count => {
    if (!managed || closing) return;
    launching = false;
    detached = count === 0;
    clearTimeout(idle);
    if (!count) scheduleExit(owned ? 30000 : 5000);
  });
  function scheduleExit(delay = 5000) {
    clearTimeout(idle);
    idle = setTimeout(async () => {
      launching = false;
      if (closing) return;
      if (retiring) return scheduleExit();
      // Refreshes drop the WebSocket too. Keep the workspace while its native owner is alive.
      if (owned && owner && alive(owner)) return scheduleExit();
      if (!busy()) return void shutdown();
      if (!owned) return scheduleExit();
      const result = await retire(true);
      if (result === 'ready') await shutdown();
      else if (!closing && detached) scheduleExit();
    }, delay).unref();
  }
  async function retire(orphan: boolean, confirmed = false) {
    if (retiring || closing || (launching && orphan)) return 'busy' as const;
    retiring = true;
    try { return await prepareClose(orphan, confirmed); }
    finally { retiring = false; }
  }
  function activate(build: string, desktop?: number) {
    if (retiring || closing) return 'busy';
    if (build !== buildId) return launching || busy() ? 'busy' : 'replace';
    if (owned && desktop) {
      if (owner && desktop !== owner && alive(owner)) return 'busy';
      owner = desktop;
    }
    // Keep the listener alive between the launcher handshake and the first WebSocket.
    launching = true;
    detached = true;
    scheduleExit(20000);
    return 'reuse';
  }
  let controller: Awaited<ReturnType<typeof listenForControl>> | undefined;
  let closing: Promise<void> | undefined;
  async function requestStop() {
    if (await retire(true) !== 'ready') return false;
    await shutdown();
    return true;
  }
  function shutdown() {
    if (!closing) {
      clearTimeout(idle);
      controller?.close();
      closing = app.close();
    }
    return closing;
  }

  try {
    if (!dev) await app.register(serveStatic, {
      root: assets,
      preCompressed: true,
      setHeaders(reply, path) {
        if (managed) reply.header('X-Twist-Build', buildId);
        // Only content-addressed assets survive an upgrade. Always revalidate the entry page.
        reply.header('Cache-Control', /\/assets\/[^/]+-[\w-]{8}\.(?:js|css|ttf)(?:\.br|\.gz)?$/.test(path)
          ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    await app.listen({ host: loopback, port: servicePort });
    // Only the process that owns the listening port initializes the database.
    openStorage();
    controller = await listenForControl(mode, shutdown, requestStop, managed ? activate : undefined,
      managed ? async confirmed => launching ? 'busy' : prepareUpdate(confirmed, () => launching) : undefined,
      managed ? selectDropped : undefined,
      owned ? async (desktop, confirmed) => desktop === owner ? retire(false, confirmed) : 'busy' : undefined);
    if (managed && buildId) activate(buildId);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      process.on(signal, () => {
        void requestStop().catch(error => console.error(error.message));
      });
    }
    console.log(`Twist Dev  ${dev ? webOrigin : serviceOrigin}`);
    process.send?.('ready');
  } catch (error) {
    await shutdown();
    throw error;
  }
}

start().catch((error: NodeJS.ErrnoException) => {
  console.error(error);
  process.send?.(error.code === 'EADDRINUSE' ? error.code : error.message);
  process.exitCode = 1;
});
