import { access, constants, lstat, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export async function checkDestination(app: string) {
  const parent = dirname(app);
  const executable = join(app, 'Contents/MacOS/Twist Dev');
  if (basename(app) !== 'Twist Dev.app' || app.startsWith('/Volumes/') || app.includes('/AppTranslocation/') ||
      app.includes('/dist/current/') || app.includes('/builds/') || await realpath(app) !== app ||
      await realpath(executable) !== executable || !(await lstat(app)).isDirectory() ||
      (await lstat(parent)).mode & 0o002) throw new Error('Unsafe update location');
  await access(parent, constants.W_OK | constants.X_OK);
}

// Keep both bundles on the installation volume. Never delete the previous app if undo fails.
export async function replaceStable(app: string, extract: (directory: string) => Promise<string>,
  prepare: () => Promise<boolean | 'cancelled'>, restart: () => void) {
  await checkDestination(app);
  const original = await lstat(app);
  const stage = await mkdtemp(join(dirname(app), '.twist-update-'));
  const backup = join(stage, 'previous.app');
  let moved = false;
  try {
    const next = await extract(stage);
    if (next !== join(stage, 'Twist Dev.app') || await realpath(next) !== next) throw new Error('Unexpected update path');
    const result = await prepare();
    if (result !== true) return result;
    await checkDestination(app);
    const current = await lstat(app);
    if (current.ino !== original.ino || current.dev !== original.dev) throw new Error('Installation changed');
    await rename(app, backup);
    moved = true;
    try {
      await rename(next, app);
      try {
        restart();
      } catch (error) {
        await rename(app, next);
        throw error;
      }
    } catch (error) {
      await rename(backup, app);
      moved = false;
      throw error;
    }
    moved = false;
    return true;
  } finally {
    if (!moved) await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}
