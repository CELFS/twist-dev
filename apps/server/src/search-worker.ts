import { parentPort, workerData } from 'node:worker_threads';
import { realpath } from 'node:fs/promises';
import { ProjectError } from './directories.ts';
import { searchFiles } from './search.ts';
import { searchOptions } from './search-pattern.ts';

const { root, mode, query, options } = workerData;
try {
  const project = { path: root, async verify() {
    if (await realpath(root) !== root) throw new ProjectError('unavailable');
  } };
  const result = await searchFiles(project, mode, query, [], new AbortController().signal, searchOptions(options));
  parentPort!.postMessage(result);
} catch (error) {
  parentPort!.postMessage({ error: error instanceof ProjectError ? error.message : 'searchFailed' });
}
