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
  let owner: number | undefined;
  let detached = true;
  const owned = managed && process.argv.includes('--desktop');
  const { app, openStorage, busy, stopping, prepareRestart, prepareClose, selectDropped } = await createService(join(storage, 'twist.sqlite'), dev, count => {
    if (!managed || closing) return;
    launching = false;
    detached = count === 0;
    clearTimeout(idle);
    if (!count) scheduleExit(owned ? 30000 : 5000);
  });
  function scheduleExit(delay = 5000) {
    clearTimeout(idle);
    const timer = setTimeout(async () => {
      if (idle !== timer || closing || !detached) return;
      launching = false;
      try {
        // Refreshes drop the WebSocket too. Keep the workspace while its native owner is alive.
        if (owned && owner && alive(owner)) return;
        if (!owned && busy()) return;
        await requestStop();
      } catch (error) {
        console.error('Unable to retire the local service', error);
      } finally {
        if (idle === timer && !closing && detached) scheduleExit();
      }
    }, delay).unref();
    idle = timer;
  }
  function activate(build: string, desktop?: number) {
    if (stopping() || closing) return 'busy';
    if (build !== buildId) return launching || busy() || (owned && owner && alive(owner)) ? 'busy' : 'replace';
    if (owned && desktop) {
      if (!alive(desktop)) return 'busy';
      if (!detached && desktop === owner) return 'reuse';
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
    if (closing || launching || await prepareClose(true) !== 'ready') return false;
    await shutdown();
    return true;
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  function stopOnSignal() {
    void requestStop().catch(error => console.error(error.message));
  }
  function shutdown() {
    if (!closing) {
      clearTimeout(idle);
      controller?.close();
      closing = app.close().finally(() => {
        for (const signal of signals) process.off(signal, stopOnSignal);
      });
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
      owned ? desktop => prepareRestart(() => !launching && !closing && desktop === owner && alive(desktop)) : undefined,
      managed ? selectDropped : undefined,
      owned ? async (desktop, confirmed) => desktop === owner && !closing ? prepareClose(false, confirmed) : 'busy' : undefined);
    if (managed && buildId) activate(buildId);
    for (const signal of signals) process.on(signal, stopOnSignal);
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
