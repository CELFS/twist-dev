// Build a local macOS app and ZIP for the current architecture.
// Run from the workspace root with: pnpm package:mac
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build as bundle } from 'esbuild';

if (process.platform !== 'darwin') throw new Error('Run the macOS build on macOS.');
const desktop = resolve(import.meta.dirname, '..');
const root = resolve(desktop, '../..');
const server = join(root, 'apps/server');
const output = join(root, 'dist');
const electron = join(desktop, 'node_modules/electron/dist');
const metadata = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const productName = 'Twist Dev';
const arch = process.arch;
if (version !== metadata.version || metadata.devDependencies.electron !== (await readFile(join(electron, 'version'), 'utf8')).trim()) {
  throw new Error('Check the desktop, workspace and installed Electron versions.');
}

async function buildIcon(stage) {
  const source = await readFile(join(root, 'apps/web/public/twist-dev.svg'), 'utf8');
  const svg = join(stage, 'icon.svg');
  const set = join(stage, 'icon.iconset');
  const icon = join(stage, 'icon.icns');
  // Leave space around the tile in the Dock without shrinking the browser favicon.
  await writeFile(svg, source.replace('viewBox="0 0 64 64"', 'viewBox="-8 -8 80 80"'));
  await mkdir(set);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale);
      const name = 'icon_' + size + 'x' + size + (scale === 2 ? '@2x' : '') + '.png';
      execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-z', pixels, pixels, svg, '--out', join(set, name)]);
    }
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', set, '-o', icon]);
  return icon;
}

async function prepare(app, runtime) {
  // Stage only runtime files. The shell has no workspace dependencies after bundling.
  await mkdir(app);
  await copyFile(join(desktop, 'dist/main.cjs'), join(app, 'main.cjs'));
  await writeFile(join(app, 'package.json'), JSON.stringify({
    name: 'twist-dev', productName, version, main: 'main.cjs', private: true,
    description: 'A local development workspace for browser and desktop.',
  }));
  const bin = join(runtime, 'bin');
  await mkdir(bin, { recursive: true });
  const node = join(bin, 'node');
  await copyFile(process.execPath, node);
  // Keep exported symbols for native modules. Only strip the staged executable.
  execFileSync('/usr/bin/strip', ['-x', node]);
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', node]);
  await copyFile(resolve(dirname(process.execPath), '../LICENSE'), join(runtime, 'LICENSE.node'));
  await cp(join(root, 'apps/web/dist'), join(runtime, 'apps/web/dist'), { recursive: true });

  const outdir = join(runtime, 'apps/server/dist');
  const parser = join(server, 'node_modules/jsonc-parser');
  const { module } = JSON.parse(await readFile(join(parser, 'package.json'), 'utf8'));
  await bundle({
    absWorkingDir: root,
    entryPoints: ['apps/server/src/main.ts', 'apps/server/src/cli.ts'],
    platform: 'node', target: 'node24', format: 'esm', outdir, bundle: true,
    alias: { 'jsonc-parser': join(parser, module) },
    define: { TWIST_PACKAGED: 'true' },
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url), __dirname = import.meta.dirname, __filename = import.meta.filename;",
    },
  });
  // The native binding and its launch helper must remain executable outside the ASAR.
  const pty = join(server, 'node_modules/node-pty');
  const native = 'prebuilds/darwin-' + arch;
  await mkdir(join(outdir, native), { recursive: true });
  for (const file of ['pty.node', 'spawn-helper']) {
    await copyFile(join(pty, native, file), join(outdir, native, file));
  }
  await access(join(outdir, native, 'spawn-helper'), constants.X_OK);
  await copyFile(join(pty, 'LICENSE'), join(runtime, 'LICENSE.node-pty'));

  // Local rebuilds can share a version number while serving different user interfaces.
  const hash = createHash('sha256').update(JSON.stringify([version, process.version, arch]));
  const files = await readdir(join(runtime, 'apps'), { recursive: true, withFileTypes: true });
  for (const file of files.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort()) {
    hash.update(file.slice(runtime.length)).update(await readFile(file));
  }
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ type: 'module', build: hash.digest('hex') }));
}

await mkdir(output, { recursive: true });
const stage = await mkdtemp(join(output, '.mac-'));
try {
  const app = join(stage, 'shell');
  const runtime = join(stage, 'runtime');
  await prepare(app, runtime);
  process.env.TMPDIR = stage;
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  const { build, Platform, Arch } = await import('electron-builder');
  await build({
    projectDir: desktop,
    targets: Platform.MAC.createTarget(['dir'], Arch[arch]),
    publish: 'never',
    config: {
      appId: 'dev.twist.desktop', productName,
      copyright: `Copyright © ${new Date().getFullYear()} CELFS`,
      directories: { app, output },
      electronVersion: metadata.devDependencies.electron,
      electronDist: electron,
      files: ['package.json', 'main.cjs'],
      extraResources: [{ from: runtime, to: 'runtime' }],
      npmRebuild: false,
      mac: {
        icon: await buildIcon(stage),
        category: 'public.app-category.developer-tools', identity: '-', hardenedRuntime: false, notarize: false,
      },
    },
  });
  const product = join(output, arch === 'x64' ? 'mac' : 'mac-' + arch, productName + '.app');
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', product]);
  const archive = join(output, 'Twist-Dev-' + version + '-mac-' + arch + '.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', product, archive]);
  console.log(product, archive);
} finally {
  await rm(stage, { recursive: true, force: true });
}
