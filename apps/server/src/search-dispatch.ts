import { Worker } from 'node:worker_threads';
import type { FileResults } from '@twist/types';
import { ProjectError } from './directories.ts';
import type { Checkout } from './git/changes.mjs';

let running = 0;

// Keep untrusted patterns off the service event loop. Termination also interrupts synchronous backtracking.
export async function searchInWorker(project: Checkout, mode: 'names' | 'contents', query: string,
  options: string | undefined, signal: AbortSignal): Promise<FileResults> {
  await project.verify();
  signal.throwIfAborted();
  if (running >= 6) throw new ProjectError('searchBusy');
  const source = import.meta.url.endsWith('.ts') ? './search-worker.ts' : './search-worker.js';
  const worker = new Worker(new URL(source, import.meta.url), {
    workerData: { root: project.path, mode, query, options },
    resourceLimits: { maxOldGenerationSizeMb: 96, stackSizeMb: 4 },
  });
  running++;
  let timer: NodeJS.Timeout | undefined;
  const stop = () => { void worker.terminate(); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const result = await new Promise<FileResults>((resolve, reject) => {
      const fail = (code: string) => reject(new ProjectError(code));
      timer = setTimeout(() => fail('searchTimeout'), 7500);
      worker.once('message', data => data.error ? fail(data.error) : resolve(data));
      worker.once('error', () => fail('searchFailed'));
      worker.once('exit', () => fail('searchFailed'));
    });
    signal.throwIfAborted();
    await project.verify();
    return result;
  } finally {
    signal.removeEventListener('abort', stop);
    clearTimeout(timer);
    try { await worker.terminate(); } finally { running--; }
  }
}
