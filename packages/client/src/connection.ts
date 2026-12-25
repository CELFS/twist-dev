import { routes } from '@twist/core';
import type { ClientKind, WorkspaceSnapshot } from '@twist/types';

const changes = new EventTarget();

export function watchProject(id: number, refresh: () => void) {
  changes.addEventListener(String(id), refresh);
  return () => changes.removeEventListener(String(id), refresh);
}

export function subscribeWorkspace(
  client: ClientKind,
  receive: (snapshot: WorkspaceSnapshot) => void,
  disconnected: () => void,
) {
  const url = new URL(routes.events, location.origin);
  url.protocol = 'ws:';
  url.searchParams.set('client', client);
  let socket: WebSocket | undefined;
  let retry: number | undefined;
  let firstSnapshot: number | undefined;
  let delay = 500;
  let suspended = false;

  function release() {
    window.clearTimeout(retry);
    window.clearTimeout(firstSnapshot);
    const previous = socket;
    socket = undefined;
    previous?.close();
  }

  function connect() {
    if (suspended || socket) return;
    window.clearTimeout(retry);
    const current = socket = new WebSocket(url);
    let review: WorkspaceSnapshot['review'] | undefined;
    function reconnect() {
      if (current !== socket) return;
      release();
      disconnected();
      retry = window.setTimeout(connect, delay);
      delay = Math.min(10000, delay * 2);
    }
    firstSnapshot = window.setTimeout(reconnect, 5000);
    current.onmessage = event => {
      if (current !== socket) return;
      window.clearTimeout(firstSnapshot);
      delay = 500;
      const message = JSON.parse(event.data) as Omit<WorkspaceSnapshot, 'review'> & { review?: WorkspaceSnapshot['review'] } | { invalidate: number };
      if ('invalidate' in message) changes.dispatchEvent(new Event(String(message.invalidate)));
      else {
        review = message.review ?? review;
        if (review) receive({ ...message, review });
        else reconnect();
      }
    };
    current.onclose = reconnect;
  }

  function suspend() {
    suspended = true;
    release();
  }
  function resume() {
    if (suspended) disconnected();
    suspended = false;
    connect();
  }
  function onVisibilityChange() {
    if (!document.hidden) connect();
  }

  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', resume);
  window.addEventListener('online', connect);
  document.addEventListener('visibilitychange', onVisibilityChange);
  connect();
  return () => {
    suspend();
    window.removeEventListener('pagehide', suspend);
    window.removeEventListener('pageshow', resume);
    window.removeEventListener('online', connect);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
