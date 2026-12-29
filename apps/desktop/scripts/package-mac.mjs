// Build a local macOS app and ZIP for the current architecture.
// Run from the workspace root with: pnpm package:mac
// With a configured Developer ID and notarization, run from a clean checkout:
// TWIST_TEAM_ID=<team> TWIST_BUILD=<sequence> node apps/desktop/scripts/package-mac.mjs --release
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build as bundle } from 'esbuild';
import { bundleVersion, releaseBuild, releaseName } from '../../../packages/core/src/update.ts';
import { publishLocal } from './local-build.mjs';

if (process.platform !== 'darwin') throw new Error('Run the macOS build on macOS.');
const desktop = resolve(import.meta.dirname, '..');
const root = resolve(desktop, '../..');
const server = join(root, 'apps/server');
const dist = join(root, 'dist');
const electron = join(desktop, 'node_modules/electron/dist');
const metadata = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const productName = 'Twist Dev';
const arch = process.arch;
const distribution = process.argv.includes('--release');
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

function releaseIdentity() {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  if (git('status', '--porcelain')) throw new Error('Release builds require a clean checkout.');
  const source = createHash('sha256');
  for (const line of git('ls-files', '--stage', '-z').split('\0')) {
    if (!line) continue;
    const path = line.slice(line.indexOf('\t') + 1);
    if (path === 'CHANGELOG.md') continue;
    if (path === 'package.json' || path === 'apps/desktop/package.json') {
      // Ignore only the release version, even when a commit also changes scripts or dependencies.
      const { version, ...manifest } = JSON.parse(git('show', 'HEAD:' + path));
      source.update(line.slice(0, 6) + path + JSON.stringify(manifest));
    } else source.update(line);
    source.update('\0');
  }
  const identity = {
    version, arch, build: Number(process.env.TWIST_BUILD), team: process.env.TWIST_TEAM_ID,
    commit: git('rev-parse', 'HEAD').trim(), source: source.digest('hex'),
  };
  if (!releaseBuild(identity)) throw new Error('Check the version, signing team and release build number.');
  return identity;
}

const release = distribution ? releaseIdentity() : undefined;
if (release) execFileSync('pnpm', ['build'], { cwd: root, stdio: 'inherit' });

async function prepare(app, runtime) {
  // Stage only runtime files. The shell has no workspace dependencies after bundling.
  await mkdir(app);
  await copyFile(join(desktop, 'dist/main.cjs'), join(app, 'main.cjs'));
  await copyFile(join(desktop, 'dist/preload.cjs'), join(app, 'preload.cjs'));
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
  await mkdir(join(runtime, 'apps/server/shell'), { recursive: true });
  await copyFile(join(server, 'shell/.zshrc'), join(runtime, 'apps/server/shell/.zshrc'));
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
  const native = 'prebuilds/darwin-' + arch;
  await mkdir(join(outdir, native), { recursive: true });
  await copyFile(join(server, 'dist/pty.cjs'), join(outdir, 'pty.cjs'));
  for (const file of ['pty.node', 'spawn-helper', 'preview-helper']) {
    await copyFile(join(server, 'dist', native, file), join(outdir, native, file));
  }
  await access(join(outdir, native, 'spawn-helper'), constants.X_OK);
  await access(join(outdir, native, 'preview-helper'), constants.X_OK);
  // esbuild inserts the banner outside its name resolution. Check the final entry points with the staged Node.
  for (const entry of ['cli.js', 'main.js', 'search-worker.js', 'pty.cjs']) {
    execFileSync(node, ['--check', join(outdir, entry)]);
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

await mkdir(dist, { recursive: true });
const stage = await mkdtemp(join(dist, '.mac-'));
const output = release ? dist : join(stage, 'product');
try {
  const app = join(stage, 'shell');
  const runtime = join(stage, 'runtime');
  await prepare(app, runtime);
  process.env.TMPDIR = stage;
  if (!release) process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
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
      files: ['package.json', 'main.cjs', 'preload.cjs'],
      extraResources: [{ from: runtime, to: 'runtime' }],
      npmRebuild: false,
      mac: {
        icon: await buildIcon(stage),
        category: 'public.app-category.developer-tools',
        identity: release ? release.team : '-', hardenedRuntime: !!release, notarize: !!release,
        ...(release && {
          bundleVersion: bundleVersion(release),
          extendInfo: { ElectronSquirrelPreventDowngrades: true },
          binaries: ['bin/node', 'apps/server/dist/prebuilds/darwin-' + arch + '/pty.node',
            'apps/server/dist/prebuilds/darwin-' + arch + '/spawn-helper',
            'apps/server/dist/prebuilds/darwin-' + arch + '/preview-helper'].map(file => 'Contents/Resources/runtime/' + file),
        }),
      },
    },
  });
  const product = join(output, arch === 'x64' ? 'mac' : 'mac-' + arch, productName + '.app');
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', product]);
  if (release) {
    if (JSON.stringify(releaseIdentity()) !== JSON.stringify(release)) throw new Error('Release source changed.');
    execFileSync('/usr/bin/codesign', ['--verify', '-R=anchor apple generic and certificate leaf[subject.OU] = "' +
      release.team + '" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists', product]);
    execFileSync('/usr/bin/xcrun', ['stapler', 'validate', product]);
  }
  const name = release ? releaseName(release) : 'Twist-Dev-' + version + '-mac-' + arch;
  const archive = join(output, name + '.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', product, archive]);
  if (release) {
    const sha256 = createHash('sha256').update(await readFile(archive)).digest('hex');
    await writeFile(join(output, name + '.json'), JSON.stringify({ ...release, sha256 }));
  }
  if (release) console.log(product, archive);
  else await publishLocal(stage, product, archive, version);
} finally {
  await rm(stage, { recursive: true, force: true });
}
