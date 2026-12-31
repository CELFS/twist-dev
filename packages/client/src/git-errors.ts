import { useSyncExternalStore } from 'react';
import { routes } from '@twist/core';

export class GitRequestError extends Error {
  constructor(key: string, readonly diagnostic?: string) { super(key); }
}

interface Notice {
  id: number;
  key?: string;
  diagnostic?: string;
  title?: string;
  target?: string;
  log?: string;
  percent?: number;
  cancel?: () => void;
  cancelling?: boolean;
  cancelled?: boolean;
  validating?: boolean;
}
const pending: Notice[] = [];
interface Running { id: number; title: string; target?: string; open: () => void }
let running: Running[] = [];
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish() {
  for (const listener of listeners) listener();
}

// Publish once at the request boundary, independent of the number of query observers.
export function reportGitError(id: number, error: unknown, diagnostic?: string) {
  if (error instanceof GitRequestError) return;
  const key = error instanceof Error ? error.message : String(error);
  pending.push({ id, key, diagnostic });
  publish();
}

export function useGitError() {
  const notice = useSyncExternalStore(subscribe, () => pending[0]);
  return { notice, dismiss() {
    if (!notice || pending[0] !== notice) return;
    pending.shift();
    publish();
  } };
}

export function useGitOperations() {
  return useSyncExternalStore(subscribe, () => running);
}

export function startGitProgress(id: number, title: string, target?: string) {
  const preparation = new AbortController();
  let token: string | undefined;
  let sending = false;
  let notice: Notice = { id, title, target, cancel };
  const entry = { id, title, target, open() {
    if (!notice.cancel || pending.includes(notice)) return;
    pending.push(notice);
    publish();
  } };
  running = [...running, entry];
  publish();

  function update(patch: Partial<Notice>) {
    const index = pending.indexOf(notice);
    notice = { ...notice, ...patch };
    if (index < 0) return;
    pending[index] = notice;
    publish();
  }

  function finish(failure?: Partial<Notice>) {
    running = running.filter(item => item !== entry);
    const index = pending.indexOf(notice);
    notice = { ...notice, ...failure, cancel: undefined };
    if (failure) {
      if (index >= 0) pending[index] = notice;
      else if (!failure.cancelled) pending.push(notice);
    } else if (index >= 0) pending.splice(index, 1);
    publish();
  }

  async function cancel() {
    if (!notice.cancel || notice.cancelling) return;
    update({ cancelling: true });
    if (!sending) preparation.abort();
    else if (token) await stop(token);
  }

  async function stop(token: string) {
    try {
      const response = await fetch(routes.git, {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1' },
        body: JSON.stringify({ action: 'cancelGit', id: String(id), token }),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
    } catch (error) {
      if (notice.cancel) update({ cancelling: false, diagnostic: (error as Error).message });
    }
  }

  // A carriage return replaces the current line. Keep CRLF intact across frames.
  let carriage = false;
  function append(text: string) {
    let log = notice.log ?? '';
    if (carriage) text = '\r' + text;
    carriage = text.endsWith('\r');
    if (carriage) text = text.slice(0, -1);
    const parts = text.replaceAll('\r\n', '\n').split('\r');
    log += parts[0];
    for (const part of parts.slice(1)) log = log.slice(0, log.lastIndexOf('\n') + 1) + part;
    const match = text.trimEnd().split(/[\r\n]/).at(-1)?.match(/\b(100|\d{1,2})%\s*\(\d+\/\d+\)/);
    update({ log, percent: match ? Number(match[1]) : undefined });
  }

  return {
    prepare(write: boolean) {
      preparation.signal.throwIfAborted();
      if (write) sending = true;
      return write ? undefined : preparation.signal;
    },
    fail(key: string, diagnostic?: string, cancelled = false) {
      finish({ key, diagnostic, cancelled: cancelled || preparation.signal.aborted });
    },
    async receive<T>(response: Response): Promise<T> {
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let rest = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) throw new Error('EOF');
          const lines = (rest + value).split('\n');
          rest = lines.pop()!;
          for (const line of lines) {
            const event = JSON.parse(line);
            if (event.token) {
              token = event.token;
              if (notice.cancelling) void stop(event.token);
            } else if (event.validating && !notice.validating) {
              update({ validating: true });
              entry.open();
            } else if (event.output) append(event.output);
            else if (event.error) {
              this.fail(event.error, event.diagnostic, event.cancelled);
              throw new GitRequestError(event.error);
            } else if ('result' in event) {
              finish();
              return event.result;
            }
          }
        }
      } catch (error) {
        if (error instanceof GitRequestError) throw error;
        this.fail((error as Error).name, (error as Error).message);
        throw new GitRequestError((error as Error).name);
      } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    },
  };
}
