// Publish verified local macOS builds. Called by pnpm package:mac from the workspace root.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { copyFile, mkdir, readFile, readlink, realpath, rename, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';

const codesign = '/usr/bin/codesign';
const launcherID = 'dev.twist.desktop.launcher';
const name = 'Twist Dev.app';

function verify(path, requirement) {
  execFileSync(codesign, ['--verify', '--deep', '--strict', '-R=' + requirement, path]);
}

async function installLauncher(stage, current, icon) {
  // Preserve the Finder/Dock entry across builds. Only its external build link changes.
  const installed = join(current, name);
  if (!existsSync(installed)) {
    const app = join(stage, name);
    const contents = join(app, 'Contents');
    const resources = join(contents, 'Resources');
    const bin = join(contents, 'MacOS');
    await mkdir(bin, { recursive: true });
    await mkdir(resources);
    await copyFile(icon, join(resources, 'icon.icns'));
    for (const locale of ['zh', 'en']) {
      const file = join(import.meta.dirname, '../../../packages/i18n/src', locale + '.json');
      const { localLaunchFailed } = JSON.parse(await readFile(file, 'utf8'));
      const dir = join(resources, locale + '.lproj');
      await mkdir(dir);
      await writeFile(join(dir, 'Localizable.strings'), '"localLaunchFailed" = ' + JSON.stringify(localLaunchFailed) + ';\n');
    }
    const plist = join(contents, 'Info.plist');
    await writeFile(plist, JSON.stringify({
      CFBundleIdentifier: launcherID, CFBundlePackageType: 'APPL', CFBundleName: 'Twist Dev',
      CFBundleExecutable: 'Launcher', CFBundleIconFile: 'icon.icns', CFBundleVersion: '1', LSUIElement: true,
    }));
    execFileSync('/usr/bin/plutil', ['-convert', 'xml1', plist]);
    execFileSync('/usr/bin/swiftc', ['-module-cache-path', join(stage, 'modules'),
      join(import.meta.dirname, 'launcher.swift'), '-o', join(bin, 'Launcher')], { stdio: 'inherit' });
    execFileSync(codesign, ['--force', '--sign', '-', app]);
    verify(app, 'identifier "' + launcherID + '"');
    await rename(app, installed);
  }
  verify(installed, 'identifier "' + launcherID + '"');
}

async function switchLink(stage, path, target) {
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && !existing.isSymbolicLink()) throw new Error('Refusing to replace ' + path);
  const destination = relative(dirname(path), target);
  if (existing && await readlink(path) === destination) return;
  const link = join(stage, 'next-link');
  await symlink(destination, link);
  await rename(link, path);
}

export async function verifyPair(stage, app, zip, hash, version) {
  const requirement = 'identifier "dev.twist.desktop" and cdhash H"' + hash + '"';
  verify(app, requirement);
  const contents = join(app, 'Contents');
  const actual = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw',
    join(contents, 'Info.plist')], { encoding: 'utf8' }).trim();
  const runtime = JSON.parse(await readFile(join(contents, 'Resources/runtime/package.json'), 'utf8'));
  if (actual !== version || runtime.release || !/^[a-f0-9]{64}$/.test(runtime.build)) {
    throw new Error('Unexpected local build metadata');
  }
  execFileSync('/usr/bin/lipo', [join(contents, 'MacOS/Twist Dev'), '-verify_arch', process.arch === 'arm64' ? 'arm64' : 'x86_64']);
  const extracted = join(stage, 'extracted');
  execFileSync('/usr/bin/ditto', ['-x', '-k', zip, extracted]);
  verify(join(extracted, name), requirement);
  execFileSync('/usr/bin/diff', ['-qr', app, join(extracted, name)]);
}

export async function publishLocal(stage, product, archive, version) {
  const dist = dirname(stage);
  const current = join(dist, 'current');
  const directory = join(dist, version);
  const platform = basename(dirname(product));
  const zip = basename(archive);
  // The signed bundle covers main, preload and Electron too, unlike the service fingerprint.
  const signature = spawnSync(codesign, ['-d', '--verbose=3', product], { encoding: 'utf8' });
  const hash = /^CDHash=([0-9a-f]{40})$/m.exec(signature.stderr)?.[1];
  if (!hash || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid build identity');
  const build = join(directory, 'builds', hash);
  const destination = join(build, platform);
  await mkdir(dirname(build), { recursive: true });
  await mkdir(current, { recursive: true });
  if (await realpath(current) !== current || await realpath(dirname(build)) !== dirname(build)) {
    throw new Error('Unexpected local build path');
  }
  if (existsSync(build)) {
    if (await realpath(destination) !== destination) throw new Error('Unexpected build destination');
    await verifyPair(stage, join(destination, name), join(build, zip), hash, version);
  } else {
    await verifyPair(stage, product, archive, hash, version);
    await rename(dirname(archive), build);
  }
  await installLauncher(stage, current, join(destination, name, 'Contents/Resources/icon.icns'));
  const latest = join(directory, 'latest');
  await switchLink(stage, join(directory, platform), join(latest, platform));
  await switchLink(stage, join(directory, zip), join(latest, zip));
  await switchLink(stage, latest, build);
  const active = join(current, 'build');
  if (existsSync(active)) {
    const previous = await realpath(active);
    if (previous !== destination) await switchLink(stage, join(current, 'previous'), previous);
  }
  await switchLink(stage, active, destination);
  console.log(join(current, name), join(destination, name), join(build, zip));
}
