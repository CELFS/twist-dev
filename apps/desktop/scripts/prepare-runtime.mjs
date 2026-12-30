// Stage the desktop runtime for pnpm package:mac and pnpm package:win.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, copyFile, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build as bundle } from 'esbuild';

const desktop = resolve(import.meta.dirname, '..');
const root = resolve(desktop, '../..');
const server = join(root, 'apps/server');

export async function prepare({ app, runtime, version, arch, productName, release, windowsNode }) {
  // Stage only runtime files. The shell has no workspace dependencies after bundling.
  await mkdir(app);
  await copyFile(join(desktop, 'dist/main.cjs'), join(app, 'main.cjs'));
  await copyFile(join(desktop, 'dist/preload.cjs'), join(app, 'preload.cjs'));
  await writeFile(join(app, 'package.json'), JSON.stringify({
    name: 'twist-dev', productName, version, main: 'main.cjs', private: true, license: 'MIT',
    description: 'A local development workspace for browser and desktop.',
  }));
  const bin = join(runtime, 'bin');
  await mkdir(bin, { recursive: true });
  const node = join(bin, windowsNode ? 'node.exe' : 'node');
  if (windowsNode) {
    await copyFile(windowsNode, node);
  } else {
    await copyFile(process.execPath, node);
    // Keep exported symbols for native modules. Only strip the staged executable.
    execFileSync('/usr/bin/strip', ['-x', node]);
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', node]);
  }
  await copyFile(join(root, 'LICENSE'), join(runtime, 'LICENSE'));
  await copyFile(resolve(dirname(process.execPath), '../LICENSE'), join(runtime, 'LICENSE.node'));
  await cp(join(root, 'apps/web/dist'), join(runtime, 'apps/web/dist'), { recursive: true });

  const outdir = join(runtime, 'apps/server/dist');
  if (!windowsNode) {
    await mkdir(join(runtime, 'apps/server/shell'), { recursive: true });
    await copyFile(join(server, 'shell/.zshrc'), join(runtime, 'apps/server/shell/.zshrc'));
  }
  const parser = join(server, 'node_modules/jsonc-parser');
  const { module } = JSON.parse(await readFile(join(parser, 'package.json'), 'utf8'));
  await bundle({
    absWorkingDir: root,
    entryPoints: ['apps/server/src/main.ts', 'apps/server/src/cli.ts', 'apps/server/src/search-worker.ts'],
    platform: 'node', target: 'node24', format: 'esm', outdir, bundle: true,
    alias: { 'jsonc-parser': join(parser, module) },
    define: { TWIST_PACKAGED: 'true' },
    banner: {
      js: "const require = process.getBuiltinModule('node:module').createRequire(import.meta.url), __dirname = import.meta.dirname, __filename = import.meta.filename;",
    },
  });
  // The native binding and its launch helper must remain executable outside the ASAR.
  const pty = join(server, 'node_modules/node-pty');
  if (windowsNode) {
    const native = 'prebuilds/win32-x64';
    await mkdir(join(outdir, native), { recursive: true });
    for (const file of ['process.node', 'trash-helper.exe']) {
      await copyFile(join(server, 'dist', native, file), join(outdir, native, file));
    }
    // ConPTY starts workers by path. Preserve the library layout outside ASAR.
    const target = join(runtime, 'apps/server/node_modules/node-pty');
    for (const name of ['lib', 'package.json', 'LICENSE', native]) {
      await cp(join(pty, name), join(target, name), {
        recursive: true, filter: path => !/\.(test\.js|map|pdb)$/i.test(path),
      });
    }
  } else {
    const native = 'prebuilds/darwin-' + arch;
    await mkdir(join(outdir, native), { recursive: true });
    await copyFile(join(server, 'dist/pty.cjs'), join(outdir, 'pty.cjs'));
    for (const file of ['pty.node', 'spawn-helper', 'preview-helper', 'trash-helper']) {
      await copyFile(join(server, 'dist', native, file), join(outdir, native, file));
    }
    await access(join(outdir, native, 'spawn-helper'), constants.X_OK);
    await access(join(outdir, native, 'preview-helper'), constants.X_OK);
    await access(join(outdir, native, 'trash-helper'), constants.X_OK);
  }
  // esbuild inserts the banner outside its name resolution. Check the final entry points with the matching Node version.
  const entries = ['cli.js', 'main.js', 'search-worker.js'];
  if (!windowsNode) entries.push('pty.cjs');
  for (const entry of entries) {
    execFileSync(windowsNode ? process.execPath : node, ['--check', join(outdir, entry)]);
  }
  await copyFile(join(pty, 'LICENSE'), join(runtime, 'LICENSE.node-pty'));

  // Local rebuilds can share a version number while serving different user interfaces.
  const hash = createHash('sha256').update(JSON.stringify([version, process.version, arch]));
  const files = await readdir(join(runtime, 'apps'), { recursive: true, withFileTypes: true });
  for (const file of files.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort()) {
    hash.update(file.slice(runtime.length)).update(await readFile(file));
  }
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ type: 'module', build: hash.digest('hex'), release }));
}
