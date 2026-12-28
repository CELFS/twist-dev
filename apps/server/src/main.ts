// From the workspace root, use pnpm dev for development or pnpm start after pnpm build.
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import serveStatic from '@fastify/static';
import { loopback, servicePort, serviceOrigin, webOrigin } from '@twist/core';
import { createService } from './service.ts';
import { buildId, listenForControl, root, storage } from './control.ts';

const dev = process.argv.includes('--dev');
const mode = dev ? 'development' : process.argv.includes('--background') ? 'background' : 'foreground';

async function start() {
  const assets = join(root, 'apps/web/dist');
  if (!dev) await access(join(assets, 'index.html'));
  await mkdir(storage, { recursive: true, mode: 0o700 });
  const managed = mode === 'background' && !!buildId;
  let idle: NodeJS.Timeout | undefined;
  let launching = false;
  const { app, openStorage, busy, prepareUpdate, selectDropped } = await createService(join(storage, 'twist.sqlite'), dev, count => {
    if (!managed || closing) return;
    launching = false;
    clearTimeout(idle);
    if (!count) scheduleExit();
  });
  function scheduleExit(delay = 5000) {
    clearTimeout(idle);
    idle = setTimeout(() => {
      launching = false;
      if (busy()) scheduleExit();
      else void shutdown();
    }, delay).unref();
  }
  function activate(build: string) {
    if (build !== buildId) return launching || busy() ? 'busy' : 'replace';
    // Keep the listener alive between the launcher handshake and the first WebSocket.
    launching = true;
    scheduleExit(20000);
    return 'reuse';
  }
  let controller: Awaited<ReturnType<typeof listenForControl>> | undefined;
  let closing: Promise<void> | undefined;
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
    controller = await listenForControl(mode, shutdown, managed ? activate : undefined,
      managed ? async confirmed => launching ? 'busy' : prepareUpdate(confirmed, () => launching) : undefined,
      managed ? selectDropped : undefined);
    if (managed && buildId) activate(buildId);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      process.once(signal, () => void shutdown());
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
