import { app, autoUpdater, type BrowserWindow } from 'electron';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { access, constants, mkdir, readFile, realpath, rename, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { loopback, releaseBuild, serviceOrigin, type UpdatePhase, type UpdateStatus } from '@twist/core';
import { discover, discoverStable, download, extractVerified, verifyApp, verifyArchive, verifyCached, type Candidate } from './releases';
import { checkDestination, replaceStable } from './stable-install';

// Squirrel stages an install even on ordinary quit. Only hand off a verified ZIP after explicit restart.
async function stage(item: Candidate, zip: string) {
  const token = '/' + randomBytes(24).toString('hex');
  let url = '';
  const server = createServer((request, response) => {
    if (request.method !== 'GET') return response.writeHead(405).end();
    if (request.url === token) {
      return response.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ url: url + '.zip', name: item.release.version, sha256: item.sha256 }));
    }
    if (request.url !== token + '.zip') return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': item.size });
    const stream = createReadStream(zip);
    response.once('close', () => stream.destroy());
    stream.on('error', () => response.destroy()).pipe(response);
  });
  try {
    server.listen(0, loopback);
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing update address');
    url = 'http://' + loopback + ':' + address.port + token;
    autoUpdater.setFeedURL({ url, serverType: 'default' });
    await new Promise<void>((resolve, reject) => {
      const failed = () => finish(new Error('Unable to stage update'));
      const done = () => finish();
      const timeout = setTimeout(failed, 120000);
      function finish(error?: Error) {
        clearTimeout(timeout);
        autoUpdater.off('update-downloaded', done);
        autoUpdater.off('update-not-available', failed);
        autoUpdater.off('error', failed);
        if (error) reject(error);
        else resolve();
      }
      autoUpdater.once('update-downloaded', done);
      autoUpdater.once('update-not-available', failed);
      autoUpdater.once('error', failed);
      try { autoUpdater.checkForUpdates(); } catch { failed(); }
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export async function enableUpdates(window: BrowserWindow, lock: { begin(): boolean; end(): void },
  prepare: () => Promise<boolean | 'cancelled'>, restore: () => Promise<unknown>) {
  const { release } = JSON.parse(await readFile(join(process.resourcesPath, 'runtime/package.json'), 'utf8'));
  if (release !== undefined && (!releaseBuild(release) || release.arch !== process.arch ||
      release.version !== app.getVersion() || process.platform !== 'darwin')) return;
  const installed = dirname(dirname(dirname(process.execPath)));
  if (release) await verifyApp(installed, release);
  const windows = process.platform === 'win32';
  const dir = join(app.getPath('userData'), 'release-download');
  const zip = join(dir, 'update.zip');
  const partial = zip + '.part';
  let item: Candidate | undefined;
  let status: UpdateStatus | undefined;
  let checking: Promise<UpdateStatus | undefined> | undefined;
  let quitting = false;
  const contents = window.webContents;
  const onError = (error: Error) => console.error('Native update failed', error.message);
  if (contents.isDestroyed()) return;
  if (release) {
    autoUpdater.on('error', onError);
    window.once('closed', () => autoUpdater.off('error', onError));
  }
  function notify() {
    if (!contents.isDestroyed() && contents.getURL() === serviceOrigin + '/') contents.send('update-status', status);
  }
  function show(phase: UpdatePhase, progress = 0) {
    if (!item) return;
    const { version, build } = item.release;
    status = { version, build, phase, progress, notes: item.notes, restriction: item.restriction };
    notify();
  }

  const canCheck = () => !status || status.phase === 'available' || status.phase === 'failed';
  async function refresh() {
    const next = release ? await discover(release) : await discoverStable(app.getVersion(), process.arch, windows);
    if (next && !release && !next.restriction) {
      try { await checkDestination(installed); } catch { next.restriction = 'updateLocation'; }
    }
    if (contents.isDestroyed() || !canCheck()) return status;
    if (release && item?.release.build && (!next?.release.build || item.release.build >= next.release.build)) return status;
    item = next;
    if (item) show('available');
    else {
      status = undefined;
      notify();
    }
    return status;
  }
  function check() {
    if (!canCheck()) return Promise.resolve(status);
    checking ??= refresh().finally(() => { checking = undefined; });
    return checking;
  }
  function automatic() {
    // Offline and private repositories are not update feeds.
    void check().catch(() => {});
  }

  async function fetchUpdate(version: string) {
    if (!item || item.restriction || item.release.version !== version ||
        (status?.phase !== 'available' && status?.phase !== 'failed')) return;
    show('downloading');
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      if (await realpath(dir) !== dir) throw new Error('Unsafe update cache');
      await rm(partial, { force: true });
      await download(item, partial, value => show('downloading', value));
      show('verifying', 100);
      await verifyArchive(item, dir, partial);
      await rename(partial, zip);
      show('ready', 100);
    } catch {
      if (await realpath(dir).catch(() => undefined) === dir) await rm(partial, { force: true }).catch(() => {});
      show('failed');
    }
  }

  async function install() {
    if (!item || item.restriction || (status?.phase !== 'ready' && status?.phase !== 'blocked')) return;
    if (!lock.begin()) return show('blocked', 100);
    show('installing', 100);
    let preparing = false;
    try {
      const candidate = item;
      await access(dirname(installed), constants.W_OK);
      if (await realpath(zip) !== zip) throw new Error('Unsafe cached update');
      await verifyCached(zip, candidate);
      async function stop() {
        preparing = true;
        return prepare();
      }
      if (candidate.release.build === undefined) {
        const result = await replaceStable(installed, target => extractVerified(candidate, target, zip), stop, () => {
          const scheduled: unknown = app.relaunch({ execPath: process.execPath, args: [] });
          if (scheduled === false) throw new Error('Relaunch failed');
        });
        if (result !== true) return show(result === 'cancelled' ? 'ready' : 'blocked', 100);
        quitting = true;
        app.quit();
        return;
      }
      const result = await stop();
      if (result !== true) return show(result === 'cancelled' ? 'ready' : 'blocked', 100);
      await stage(candidate, zip);
      quitting = true;
      autoUpdater.quitAndInstall();
    } catch {
      quitting = false;
      if (preparing) await restore().catch(() => {});
      show('failed');
    } finally {
      if (!quitting) lock.end();
    }
  }

  const trusted = (event: Electron.IpcMainEvent) => event.senderFrame === contents.mainFrame &&
    event.senderFrame.url === serviceOrigin + '/';
  contents.ipc.on('update-state', event => { if (trusted(event)) notify(); });
  contents.ipc.on('update-download', (event, version) => { if (trusted(event)) void fetchUpdate(version); });
  contents.ipc.on('update-install', event => { if (trusted(event)) void install(); });
  window.on('close', event => {
    if (status?.phase === 'installing' && !quitting) event.preventDefault();
  });
  if (!windows) {
    const cache = await realpath(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (cache && cache !== dir) throw new Error('Unsafe update cache');
    await rm(partial, { force: true });
    await rm(zip, { force: true });
    await rm(join(dir, 'verify'), { force: true, recursive: true });
  }
  if (contents.isDestroyed()) return;
  automatic();
  const timer = setInterval(automatic, 6 * 60 * 60 * 1000);
  window.once('closed', () => clearInterval(timer));
  return check;
}
