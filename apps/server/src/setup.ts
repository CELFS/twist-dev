import { managerCommand } from './platform.ts';
import { constants } from 'node:fs';
import { lstat, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { git, noLinks, ProjectError, run } from './directories.ts';

const envFile = '.env.local';

export async function environmentSource(parent: string, tree: string) {
  const target = join(tree, envFile);
  const missing = await lstat(target).then(() => false, error => error.code === 'ENOENT');
  if (!missing) return '';
  const info = await lstat(join(parent, envFile), { bigint: true });
  if (!info.isFile() || info.nlink !== 1n) return '';
  for (const path of [parent, tree]) {
    await git(path, 'check-ignore', '--quiet', '--', envFile);
    if (await git(path, 'ls-files', '--stage', '--', envFile)) return '';
  }
  return [info.dev, info.ino, info.size, info.ctimeNs].join(':');
}

export async function copyEnvironment(parent: string, tree: string, expected: string, verify: () => Promise<void>) {
  if (!expected || await environmentSource(parent, tree) !== expected) throw new ProjectError('outdated');
  const source = await open(join(parent, envFile), constants.O_RDONLY | noLinks | constants.O_NONBLOCK);
  const target = join(tree, envFile);
  try {
    const info = await source.stat({ bigint: true });
    if ([info.dev, info.ino, info.size, info.ctimeNs].join(':') !== expected) throw new ProjectError('outdated');
    await verify();
    const file = await open(target, constants.O_CREAT | constants.O_WRONLY | constants.O_EXCL | noLinks, 0o600);
    try {
      const bytes = await source.readFile();
      try {
        await file.writeFile(bytes);
      } finally {
        bytes.fill(0);
      }
      const current = await source.stat({ bigint: true });
      if (current.ctimeNs !== info.ctimeNs) throw new ProjectError('outdated');
      await verify();
    } catch (error) {
      await file.truncate(0).catch(() => {});
      const [before, after] = await Promise.all([file.stat(), lstat(target).catch(() => null)]);
      if (before.dev === after?.dev && before.ino === after.ino) await unlink(target);
      throw error;
    } finally {
      await file.close();
    }
  } finally {
    await source.close();
  }
}

export async function verifyInstall(path: string, version: string) {
  if (!version || !(await lstat(join(path, 'pnpm-lock.yaml'))).isFile()) throw new ProjectError('outdated');
  const { stdout } = await run(...managerCommand('pnpm', ['--version']), { cwd: path, windowsHide: true, timeout: 5000, env: {
    ...process.env, COREPACK_ENABLE_NETWORK: '0',
  } });
  if (stdout.trim() !== version) throw new ProjectError('versionMismatch');
}
