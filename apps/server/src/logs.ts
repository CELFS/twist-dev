import { randomBytes } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import type { ChildProcess } from 'node:child_process';
import type { ConsoleFrame } from '@twist/types';

type Listener = (frame: ConsoleFrame) => void;
const capacity = 512 * 1024;

export function processLogs() {
  const streams = new Map<number, ReturnType<typeof createLog>>();
  function get(id: number) {
    let log = streams.get(id);
    if (!log) {
      log = createLog();
      streams.set(id, log);
    }
    return log;
  }

  return {
    capture(id: number, child: ChildProcess) {
      const log = get(id);
      const generation = log.begin();
      for (const pipe of [child.stdout, child.stderr]) {
        pipe?.setEncoding('utf8');
        pipe?.on('data', (chunk: string) => log.append(generation, chunk));
        pipe?.on('error', () => {});
      }
      child.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code) log.append(generation, error.code + '\n');
      });
    },
    subscribe: (id: number, send: Listener) => get(id).subscribe(send),
    retain(ids: Set<number>) {
      for (const [id, log] of streams) {
        if (ids.has(id)) continue;
        log.dispose();
        streams.delete(id);
      }
    },
  };
}

function createLog() {
  const listeners = new Set<Listener>();
  let source = randomBytes(12).toString('hex');
  let history = '';
  let pending = '';
  let offset = 0;
  let timer: NodeJS.Timeout | undefined;

  function flush() {
    timer = undefined;
    if (!pending) return;
    const text = pending;
    pending = '';
    const frame: ConsoleFrame = { type: 'logs', source, text, offset: offset - text.length, reset: false };
    for (const send of listeners) send(frame);
  }

  return {
    begin() {
      source = randomBytes(12).toString('hex');
      pending = history = '';
      offset = 0;
      for (const send of listeners) send({ type: 'logs', source, text: '', offset: 0, reset: true });
      return source;
    },
    append(generation: string, data: string) {
      if (generation !== source) return;
      const text = stripVTControlCharacters(data).replace(/\r(?!\n)/g, '\n');
      offset += text.length;
      history = (history + text).slice(-capacity);
      if (!listeners.size) return;
      pending = (pending + text).slice(-capacity);
      timer ??= setTimeout(flush, 50);
    },
    subscribe(send: Listener) {
      clearTimeout(timer);
      flush();
      listeners.add(send);
      send({ type: 'logs', source, text: history, offset: offset - history.length, reset: true });
      return () => { listeners.delete(send); };
    },
    dispose() {
      clearTimeout(timer);
      listeners.clear();
      pending = history = source = '';
    },
  };
}
