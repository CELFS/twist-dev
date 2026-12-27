import { execFile } from 'node:child_process';
import { readFile, readlink, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

// Only local build archives participate. Extracted ZIPs and installed releases restart in place.
export async function localExecutable(resources: string) {
  const bundle = await realpath(join(resources, '../..'));
  const dist = join(bundle, '../../../../..');
  const folder = process.arch === 'arm64' ? 'mac-arm64' : 'mac';
  const pattern = /^(\d+\.\d+\.\d+)\/builds\/([a-f0-9]{40})\/(mac-arm64|mac)$/;
  if (!dist.endsWith('/dist') || !pattern.test(dirname(bundle).slice(dist.length + 1))) return;
  const metadata = JSON.parse(await readFile(join(resources, 'runtime/package.json'), 'utf8'));
  if (metadata.release) return;

  const link = await readlink(join(dist, 'current/build'));
  const target = link.startsWith('../') && pattern.exec(link.slice(3));
  if (!target || target[3] !== folder) throw new Error('Invalid local build');
  const app = join(dist, target[0], 'Twist Dev.app');
  const executable = join(app, 'Contents/MacOS/Twist Dev');
  if (await realpath(executable) !== executable) throw new Error('Unexpected application path');
  await promisify(execFile)('/usr/bin/codesign', ['--verify', '--deep', '--strict',
    `-R=identifier "dev.twist.desktop" and cdhash H"${target[2]}"`, app]);
  return executable;
}
