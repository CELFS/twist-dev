// Build an unsigned Windows x64 installer locally on macOS.
// Run from the repository root with: pnpm package:win
import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { prepare } from './prepare-runtime.mjs';

const desktop = resolve(import.meta.dirname, '..');
const root = resolve(desktop, '../..');
const dist = join(root, 'dist');
const assets = join(dist, 'windows-assets');
const metadata = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const productName = 'Twist Dev';
const electron = metadata.devDependencies.electron;
const checksums = JSON.parse(await readFile(join(desktop, 'node_modules/electron/checksums.json'), 'utf8'));
const zip = 'electron-v' + electron + '-win32-x64.zip';
if (process.platform !== 'darwin' || process.version !== 'v24.22.1' || !checksums[zip] ||
    metadata.version !== version || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error('Check macOS, Node.js 24.22.1, installed Electron and workspace versions.');
}

async function asset(stage, file, url, expected) {
  const target = join(assets, file);
  const source = existsSync(target) ? target : join(stage, file);
  if (source !== target) execFileSync('/usr/bin/curl', ['-fsSL', url, '-o', source]);
  if (hash('sha256', await readFile(source)) !== expected) throw new Error('Checksum mismatch for ' + file);
  if (source !== target) await rename(source, target);
  return target;
}

async function buildIcon(stage) {
  const sizes = [16, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const frames = [header];
  let offset = header.length;
  for (const [i, size] of sizes.entries()) {
    const png = join(stage, size + '.png');
    execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-z', String(size), String(size),
      join(root, 'apps/web/public/twist-dev.svg'), '--out', png]);
    const bytes = await readFile(png);
    const row = 6 + i * 16;
    header[row] = header[row + 1] = size % 256;
    header.writeUInt16LE(1, row + 4);
    header.writeUInt16LE(32, row + 6);
    header.writeUInt32LE(bytes.length, row + 8);
    header.writeUInt32LE(offset, row + 12);
    frames.push(bytes);
    offset += bytes.length;
  }
  const icon = join(stage, 'icon.ico');
  await writeFile(icon, Buffer.concat(frames));
  return icon;
}

await mkdir(assets, { recursive: true });
const stage = await mkdtemp(join(dist, '.win-'));
try {
  process.env.TMPDIR = stage;
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  const windowsNode = await asset(stage, 'node.exe', 'https://nodejs.org/dist/' + process.version + '/win-x64/node.exe',
    'd702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5');
  const electronDist = await asset(stage, zip, 'https://github.com/electron/electron/releases/download/v' + electron + '/' + zip, checksums[zip]);
  execFileSync(process.execPath, [join(root, 'apps/server/scripts/build-windows.mjs')], { stdio: 'inherit' });
  const app = join(stage, 'shell');
  const runtime = join(stage, 'runtime');
  const output = join(stage, 'product');
  const artifactName = 'Twist-Dev-' + version + '-win-x64.exe';
  await prepare({ app, runtime, version, arch: 'x64', productName, windowsNode });
  const { build, Platform, Arch } = await import('electron-builder');
  await build({
    projectDir: desktop, targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64), publish: 'never',
    config: {
      appId: 'dev.twist.desktop', productName,
      copyright: 'Copyright © ' + new Date().getFullYear() + ' CELFS',
      directories: { app, output }, electronVersion: electron, electronDist,
      files: ['package.json', 'main.cjs', 'preload.cjs'],
      extraResources: [{ from: runtime, to: 'runtime' }],
      npmRebuild: false,
      win: { icon: await buildIcon(stage), signExecutable: false },
      nsis: { artifactName },
    },
  });
  const target = join(dist, version);
  await mkdir(target, { recursive: true });
  const unpacked = join(output, 'win-unpacked');
  execFileSync('/usr/bin/diff', ['-qr', runtime, join(unpacked, 'resources/runtime')]);
  await rename(join(output, artifactName), join(target, artifactName));
  console.log(join(target, artifactName));
} finally { await rm(stage, { recursive: true, force: true }); }
