// From the workspace root after pnpm build, run pnpm service:start, service:status or service:stop.
import { fork } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { connect } from 'node:net';
import { serviceOrigin, serviceStartExit, webOrigin } from '@twist/core';
import { buildId, control } from './control.ts';

async function start() {
  const args = ['--background'];
  if (buildId && process.argv[3] === '--desktop') args.push('--desktop');
  const child = fork(new URL('./main.js', import.meta.url), args, {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: [],
  });
  const result = await new Promise<string | undefined>((resolve, reject) => {
    child.once('error', reject);
    child.once('message', message => resolve(String(message)));
    child.once('exit', () => resolve(undefined));
  }).finally(() => {
    if (child.connected) child.disconnect();
    child.unref();
  });

  // A concurrent launch can win the port just before its control socket is ready.
  for (let i = 0; i < 20; i++) {
    const mode = await control(buildId ? 'activate' : 'status');
    if (mode !== 'stopped') return mode;
    if (result !== 'EADDRINUSE') break;
    await wait(50);
  }
  if (result === 'EADDRINUSE') {
    process.exitCode = serviceStartExit.portInUse;
    throw new Error(`Another process is using ${serviceOrigin}.`);
  }
  if (result === undefined) process.exitCode = serviceStartExit.exitedEarly;
  throw new Error(result ?? 'Local service exited before it was ready.');
}

function portReleased() {
  const address = new URL(serviceOrigin);
  return new Promise<boolean>(resolve => {
    const socket = connect({ host: address.hostname, port: Number(address.port) });
    function finish(free: boolean) {
      socket.destroy();
      resolve(free);
    }
    socket.setTimeout(1000, () => finish(false));
    socket.once('connect', () => finish(false));
    socket.once('error', (error: NodeJS.ErrnoException) => finish(error.code === 'ECONNREFUSED'));
  });
}

async function run(command: string | undefined) {
  if ((command === 'prepare-update' || command === 'confirm-restart' ||
    command === 'desktop-close' || command === 'confirm-close') && buildId) {
    const result = await control(command);
    if (result === 'stopped' && !await portReleased()) throw new Error('Local service port is still in use.');
    console.log(result);
    return;
  }
  if (command !== 'start' && command !== 'stop' && command !== 'status') {
    throw new Error('Expected start, status or stop.');
  }
  let mode = await control(command === 'stop' ? 'stop' : command === 'start' && buildId ? 'activate' : 'status');
  if (command === 'start' && mode === 'stopped') mode = await start();
  if (command === 'start' && mode === 'development') {
    throw new Error('Development mode is active. Use pnpm dev:desktop to connect to it.');
  }
  if (command === 'stop' && mode === 'busy') {
    throw new Error('Close connected clients and finish active work before stopping the service.');
  }
  if (command === 'stop' && mode === 'stopped' && !await portReleased()) {
    throw new Error('Local service port is still in use.');
  }
  if (mode === 'busy' || mode === 'legacy') {
    console.log('update-pending');
    return;
  }
  const address = mode === 'development' ? webOrigin : serviceOrigin;
  console.log(mode === 'stopped' ? 'Twist Dev stopped' : `Twist Dev (${mode})  ${address}`);
}

run(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode ??= process.argv[2] === 'start' && error.name === 'AbortError' ? serviceStartExit.timeout : 1;
});
