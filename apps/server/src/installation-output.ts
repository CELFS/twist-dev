import type { ChildProcess } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import type { ConsoleFrame, TerminalSession } from '@twist/types';

// Installation uses pipes, not a PTY. Only the project runner can stop the child.
export function installationOutput(info: TerminalSession, child: ChildProcess, changed: () => void) {
  type Send = (frame: ConsoleFrame) => void;
  const listeners = new Set<Send>();
  let history = '';
  function append(data: string) {
    const text = stripVTControlCharacters(data).replace(/\r\n?|\n/g, '\r\n');
    history = (history + text).slice(-512 * 1024);
    for (const send of listeners) send({ type: 'output', text });
  }
  const pipes = [child.stdout, child.stderr];
  const ignore = () => {};
  for (const pipe of pipes) {
    pipe?.setEncoding('utf8');
    pipe?.on('data', append);
    pipe?.on('error', ignore);
  }
  child.once('error', (error: NodeJS.ErrnoException) => {
    if (error.code) append(error.code + '\n');
  });
  child.once('close', (exitCode, signal) => {
    for (const pipe of pipes) {
      pipe?.off('data', append);
      pipe?.off('error', ignore);
    }
    info.exit = { exitCode: exitCode ?? 1, signal: signal ?? undefined };
    info.clients = 0;
    for (const send of listeners) send({ type: 'exit' });
    listeners.clear();
    changed();
  });
  return {
    info, pid: child.pid,
    screen: (): Extract<ConsoleFrame, { type: 'screen' }> =>
      ({ type: 'screen', text: history, cols: 100, rows: 24, directories: [[0, info.path]] }),
    attach(send: Send) {
      send(this.screen());
      if (info.exit) send({ type: 'exit' });
      else {
        listeners.add(send);
        info.clients = listeners.size;
        changed();
      }
      return {
        input() {}, fit() {},
        detach() {
          if (!listeners.delete(send)) return;
          info.clients = listeners.size;
          changed();
        },
      };
    },
  };
}
