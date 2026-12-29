import { app, autoUpdater, type BrowserWindow } from 'electron';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { access, constants, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { loopback, releaseBuild, serviceOrigin, type UpdatePhase, type UpdateStatus } from '@twist/core';
import { discover, download, verifyApp, verifyArchive, verifyCached, type Candidate } from './releases';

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
  if (!releaseBuild(release) || release.arch !== process.arch || release.version !== app.getVersion()) return;
  const installed = dirname(dirname(dirname(process.execPath)));
  await verifyApp(installed, release);
  const dir = join(app.getPath('userData'), 'release-download');
  const zip = join(dir, 'update.zip');
  const partial = zip + '.part';
  let item: Candidate | undefined;
  let status: UpdateStatus | undefined;
  let checking = false;
  let quitting = false;
  const contents = window.webContents;
  const onError = (error: Error) => console.error('Native update failed', error.message);
  if (contents.isDestroyed()) return;
  autoUpdater.on('error', onError);
  window.once('closed', () => autoUpdater.off('error', onError));
  function notify() {
    if (status && !contents.isDestroyed() && contents.getURL() === serviceOrigin + '/') contents.send('update-status', status);
  }
  function show(phase: UpdatePhase, progress = 0) {
    if (!item) return;
    const { version, build } = item.release;
    status = { version, build, phase, progress };
    notify();
  }

  const canCheck = () => !status || status.phase === 'available' || status.phase === 'failed';
  async function check() {
    if (checking || !canCheck()) return;
    checking = true;
    try {
      const next = await discover(release);
      if (!next || (item && item.release.build >= next.release.build) || contents.isDestroyed() || !canCheck()) return;
      item = next;
      show('available');
    } catch {
      // Offline and private repositories are not update feeds.
    } finally {
      checking = false;
    }
  }

  async function fetchUpdate() {
    if (!item || (status?.phase !== 'available' && status?.phase !== 'failed')) return;
    show('downloading');
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await rm(partial, { force: true });
      await download(item, partial, value => show('downloading', value));
      show('verifying', 100);
      await verifyArchive(item, dir, partial);
      await rename(partial, zip);
      show('ready', 100);
    } catch {
      await rm(partial, { force: true }).catch(() => {});
      show('failed');
    }
  }

  async function install() {
    if (!item || (status?.phase !== 'ready' && status?.phase !== 'blocked')) return;
    if (!lock.begin()) return show('blocked', 100);
    show('installing', 100);
    let preparing = false;
    try {
      await access(dirname(installed), constants.W_OK);
      await verifyCached(zip, item);
      preparing = true;
      const result = await prepare();
      if (result !== true) return show(result === 'cancelled' ? 'ready' : 'blocked', 100);
      await stage(item, zip);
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
  contents.ipc.on('update-download', event => { if (trusted(event)) void fetchUpdate(); });
  contents.ipc.on('update-install', event => { if (trusted(event)) void install(); });
  window.on('close', event => {
    if (status?.phase === 'installing' && !quitting) event.preventDefault();
  });
  await rm(partial, { force: true });
  await rm(zip, { force: true });
  await rm(join(dir, 'verify'), { force: true, recursive: true });
  if (contents.isDestroyed()) return;
  void check();
  const timer = setInterval(check, 6 * 60 * 60 * 1000);
  window.once('closed', () => clearInterval(timer));
}
