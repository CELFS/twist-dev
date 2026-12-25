// Restore the macOS terminal helper's executable bit after dependency installation.
// Run from the workspace root with: pnpm --filter @twist/server run postinstall
import { chmod, copyFile, lstat, rename, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (process.platform === 'darwin') {
  const path = fileURLToPath(new URL('../node_modules/node-pty/prebuilds/darwin-' + process.arch + '/spawn-helper', import.meta.url));
  const info = await lstat(path);
  if (!info.isFile()) throw new Error('Invalid terminal helper');
  if (!(info.mode & 0o100)) {
    // Avoid changing permissions on hard links to a shared package store.
    const local = path + '.' + process.pid;
    await copyFile(path, local, constants.COPYFILE_EXCL);
    try {
      await chmod(local, (info.mode & 0o777) | 0o100);
      await rename(local, path);
    } catch (error) {
      await unlink(local);
      throw error;
    }
  }
}
