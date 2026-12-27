import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { loopback, serviceOrigin, webPort } from '@twist/core';
import metadata from '../../package.json' with { type: 'json' };

export default defineConfig({
  define: { TWIST_VERSION: JSON.stringify(metadata.version) },
  plugins: [react(), tailwindcss(), {
    name: 'compress-workspace-assets',
    apply: 'build',
    async writeBundle(options, bundle) {
      const dir = options.dir;
      if (!dir) return;
      await Promise.all(Object.keys(bundle).map(async file => {
        if (!/\.(js|css)$/.test(file)) return;
        const path = resolve(dir, file);
        const source = await readFile(path);
        const br = await promisify(brotliCompress)(source, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
        await writeFile(path + '.br', br);
        await writeFile(path + '.gz', await promisify(gzip)(source));
      }));
    },
  }],
  server: {
    host: loopback,
    port: webPort,
    strictPort: true,
    cors: false,
    // Keep private workspace data and local notes outside Vite's file server.
    fs: {
      allow: [import.meta.dirname, resolve(import.meta.dirname, '../../packages'), resolve(import.meta.dirname, '../../node_modules')],
    },
    proxy: {
      '/api': { target: serviceOrigin, ws: true },
    },
  },
});
