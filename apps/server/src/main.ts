// From the workspace root, use pnpm dev for development or pnpm start after pnpm build.
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import serveStatic from '@fastify/static';
import { loopback, servicePort, serviceOrigin, webOrigin } from '@twist/core';
import { createService } from './service.ts';

const dev = process.argv.includes('--dev');
const root = resolve(import.meta.dirname, '../../..');
const storage = join(root, 'local');
await mkdir(storage, { recursive: true, mode: 0o700 });
const app = await createService(join(storage, 'twist.sqlite'), dev);

try {
  if (!dev) await app.register(serveStatic, { root: join(root, 'apps/web/dist') });
  await app.listen({ host: loopback, port: servicePort });
  console.log(`Twist Dev  ${dev ? webOrigin : serviceOrigin}`);
} catch (error) {
  await app.close();
  throw error;
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => void app.close());
}
