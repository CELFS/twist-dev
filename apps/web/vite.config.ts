import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { loopback, serviceOrigin, webPort } from '@twist/core';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
