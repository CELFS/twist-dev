// Build a local macOS app and ZIP for the current architecture.
// Run from the workspace root with: pnpm package:mac
// With a configured Developer ID and notarization, run from a clean checkout:
// TWIST_TEAM_ID=<team> TWIST_BUILD=<sequence> node apps/desktop/scripts/package-mac.mjs --release
// For a stable ZIP, sign its manifest with ~/.config/twist-dev/release-signing/update-ed25519.pem:
// node apps/desktop/scripts/package-mac.mjs --sign-update
// TWIST_UPDATE_NOTES points to a JSON object with optional zh and en entries containing title and summary.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { signArchive } from './sign-update.mjs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { prepare } from './prepare-runtime.mjs';
import { bundleVersion, releaseBuild, releaseName } from '../../../packages/core/src/update.ts';
import { publishLocal, verifyPair } from './local-build.mjs';
import { metadataLimit, stableVersion, updateNotes } from '../src/update-manifest.ts';

if (process.platform !== 'darwin') throw new Error('Run the macOS build on macOS.');
const desktop = resolve(import.meta.dirname, '..');
const root = resolve(desktop, '../..');
const dist = join(root, 'dist');
const electron = join(desktop, 'node_modules/electron/dist');
const metadata = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const productName = 'Twist Dev';
const arch = process.arch;
const distribution = process.argv.includes('--release');
const signing = process.argv.includes('--sign-update');
if (signing && (distribution || !stableVersion.test(version))) throw new Error('Check stable update signing options.');
const notes = (distribution || signing) && process.env.TWIST_UPDATE_NOTES
  ? updateNotes(JSON.parse(await readFile(process.env.TWIST_UPDATE_NOTES, 'utf8'))) : undefined;

async function writeMetadata(path, data) {
  const bytes = Buffer.from(JSON.stringify(data));
  if (bytes.length >= metadataLimit) throw new Error('Update metadata is too large.');
  await writeFile(path, bytes, signing ? { flag: 'wx' } : undefined);
}

// Sign exactly the final local archive, even if a later build changes the latest link.
async function signStable() {
  const directory = join(dist, version);
  const build = await realpath(join(directory, 'latest'));
  const hash = build.slice(build.lastIndexOf('/') + 1);
  if (!/^[a-f0-9]{40}$/.test(hash) || build !== join(directory, 'builds', hash)) throw new Error('Invalid build path');
  const name = 'Twist-Dev-' + version + '-mac-' + arch;
  const archive = join(build, name + '.zip');
  const product = join(build, arch === 'arm64' ? 'mac-arm64' : 'mac', productName + '.app');
  if (await realpath(archive) !== archive || await realpath(product) !== product) throw new Error('Invalid build links');
  const stage = await mkdtemp(join(dist, '.verify-'));
  try {
    await verifyPair(stage, product, archive, hash, version);
    const envelope = await signArchive(archive, name + '.zip', version, arch, notes);
    const manifest = join(build, name + '.json');
    await writeMetadata(manifest, envelope);
    console.log(archive, manifest);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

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

if (signing) {
  await signStable();
  process.exit(0);
}

const release = distribution ? releaseIdentity() : undefined;
if (release) execFileSync('pnpm', ['build'], { cwd: root, stdio: 'inherit' });

await mkdir(dist, { recursive: true });
const stage = await mkdtemp(join(dist, '.mac-'));
const output = release ? dist : join(stage, 'product');
try {
  const app = join(stage, 'shell');
  const runtime = join(stage, 'runtime');
  await prepare({ app, runtime, version, arch, productName, release });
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
            'apps/server/dist/prebuilds/darwin-' + arch + '/preview-helper',
            'apps/server/dist/prebuilds/darwin-' + arch + '/trash-helper'].map(file => 'Contents/Resources/runtime/' + file),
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
    await writeMetadata(join(output, name + '.json'), { ...release, sha256, notes });
  }
  if (release) console.log(product, archive);
  else await publishLocal(stage, product, archive, version);
} finally {
  await rm(stage, { recursive: true, force: true });
}
