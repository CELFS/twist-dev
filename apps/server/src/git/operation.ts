import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { windowsJobs } from '../windows-jobs.ts';

interface Operation {
  signal: AbortSignal;
  output: (text: string) => void;
  validating: () => void;
}

export const gitOperation = new AsyncLocalStorage<Operation>();

// Each response owns its output. Only its reader receives the cancellation token.
export function gitStreams() {
  const active = new Map<string, { id: number; controller: AbortController }>();
  return {
    cancel(id: number, token: string) {
      const entry = active.get(token);
      if (entry?.id !== id) return false;
      entry.controller.abort();
      return true;
    },
    open(id: number, controller: AbortController) {
      const token = randomBytes(32).toString('hex');
      active.set(token, { id, controller });
      const body = new PassThrough();
      const send = (data: object) => {
        if (!body.destroyed && !body.writableEnded) body.write(JSON.stringify(data) + '\n');
      };
      send({ token });
      body.once('close', () => active.delete(token));
      let buffer = '';
      let scheduled: NodeJS.Immediate | undefined;
      function flush() {
        scheduled = undefined;
        if (buffer) send({ output: buffer });
        buffer = '';
      }
      return {
        body,
        run<T>(work: () => Promise<T>) {
          return gitOperation.run({ signal: controller.signal, validating: () => send({ validating: true }), output(text) {
            if (body.destroyed || body.writableEnded) return;
            buffer += text;
            scheduled ??= setImmediate(flush);
          } }, work);
        },
        finish(data: object) {
          active.delete(token);
          clearImmediate(scheduled);
          flush();
          send(data);
          body.end();
        },
      };
    },
  };
}

// Trace2 uses a separate descriptor. Never copy trace records (including argv) into the log.
function watchCommit(child: ReturnType<typeof spawn>, validating: () => void) {
  const pipe = child.stdio[3];
  if (!pipe || !('readable' in pipe)) return;
  const events = createInterface({ input: pipe });
  let root: string | undefined;
  let announced = false;
  events.on('line', line => {
    if (announced) return;
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event?.event === 'version' && typeof event.sid === 'string') root ??= event.sid;
    if (root && event?.sid === root && event.event === 'child_start' && event.child_class === 'hook' &&
        (event.hook_name === 'pre-commit' || event.hook_name === 'commit-msg')) {
      announced = true;
      validating();
    }
  });
  // A hook may leave a descendant holding an inherited descriptor.
  events.on('error', () => events.close());
  child.once('exit', () => pipe.destroy());
}

// A manual operation can run several checks, a hook and a final verification.
// Stop only the active children of this request, and wait for their pipes to close.
export function operationCommand(tool: string, argv: string[], options: {
  cwd?: string; env: NodeJS.ProcessEnv; timeout: number; watchCommit?: boolean;
}) {
  const operation = gitOperation.getStore()!;
  operation.signal.throwIfAborted();
  const settings = { cwd: options.cwd, env: options.env, detached: !windowsJobs, windowsHide: true };
  const child = options.watchCommit ? spawn(tool, argv, {
    ...settings, env: { ...options.env, GIT_TRACE2_EVENT: '3' }, stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  }) : spawn(tool, argv, settings);
  if (options.watchCommit) watchCommit(child, operation.validating);
  const stdout: Buffer[] = [];
  child.stdout.on('data', chunk => stdout.push(chunk));
  const stderr: Buffer[] = [];
  if (tool !== 'git') child.stderr.on('data', chunk => stderr.push(chunk));
  const promise = new Promise<{ stdout: Buffer }>((resolve, reject) => {
    let failure: Error | undefined;
    child.once('error', error => { failure = error; });
    let stopJob: (() => void) | undefined;
    if (windowsJobs && child.pid) {
      try { stopJob = windowsJobs.bind(child.pid); }
      catch (error) { failure = error as Error; child.kill(); }
    }
    const stop = () => {
      if (!child.pid || child.pid <= 1 || child.exitCode !== null || child.signalCode !== null) return;
      try {
        if (windowsJobs) stopJob?.();
        else process.kill(-child.pid, 'SIGTERM');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') failure = error as Error;
      }
    };
    const timer = setTimeout(stop, options.timeout);
    operation.signal.addEventListener('abort', stop, { once: true });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      operation.signal.removeEventListener('abort', stop);
      const result = { stdout: Buffer.concat(stdout) };
      if (failure) reject(failure);
      else if (code === 0) resolve(result);
      else reject(Object.assign(new Error(), result, { code, signal, stderr: Buffer.concat(stderr) }));
    });
  });
  return Object.assign(promise, { child });
}
