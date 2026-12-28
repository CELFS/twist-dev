import { randomBytes } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import type { ChildProcess } from 'node:child_process';
import type { ConsoleFrame } from '@twist/types';

type Listener = (frame: ConsoleFrame) => void;
const capacity = 512 * 1024;

export function processLogs() {
  const captured = new WeakSet<ChildProcess>();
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
    writer(id: number) {
      const log = get(id);
      const generation = log.begin();
      return (text: string) => log.append(generation, text);
    },
    capture(id: number, child: ChildProcess) {
      if (captured.has(child)) return;
      captured.add(child);
      const append = this.writer(id);
      const pipes = [child.stdout, child.stderr];
      const ignore = () => {};
      for (const pipe of pipes) {
        pipe?.setEncoding('utf8');
        pipe?.on('data', append);
        pipe?.on('error', ignore);
      }
      function failed(error: NodeJS.ErrnoException) {
        if (error.code) append(error.code + '\n');
      }
      child.once('error', failed);
      child.once('close', () => {
        child.off('error', failed);
        for (const pipe of pipes) {
          pipe?.off('data', append);
          pipe?.off('error', ignore);
        }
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
  let generation = 0;
  let history = '';
  let runStart = 0;
  let previous = '';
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
      // A restart changes the writer, not the project's in-memory scrollback.
      const tail = history.slice(Math.max(0, history.length - Math.min(16384, offset - runStart)));
      if (tail.trim()) {
        previous = tail;
        for (const send of listeners) send({ type: 'logs', source, text: '', offset: offset - pending.length, reset: false, previous });
      }
      if (history && !history.endsWith('\n')) this.append(generation, '\n');
      runStart = offset;
      return ++generation;
    },
    append(writer: number, data: string) {
      if (writer !== generation) return;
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
      send({ type: 'logs', source, text: history, offset: offset - history.length, reset: true, previous });
      return () => {
        listeners.delete(send);
        if (!listeners.size) {
          clearTimeout(timer);
          timer = undefined;
          pending = '';
        }
      };
    },
    dispose() {
      clearTimeout(timer);
      listeners.clear();
      generation++;
      pending = history = previous = source = '';
    },
  };
}
