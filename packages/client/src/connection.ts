import { routes } from '@twist/core';
import type { ClientKind, ServerUsage, ServiceSample, WorkspaceSnapshot } from '@twist/types';

type EventFrame = (Omit<WorkspaceSnapshot, 'review'> & { review?: WorkspaceSnapshot['review'] })
  | { usage: ServerUsage } | { invalidate: number } | { samples: ServiceSample[] };

// Correlate this page's terminal sockets across event-stream reconnects.
export const viewer = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
const changes = new EventTarget();
let workspaceSocket: WebSocket | undefined;
export function refreshProjects() {
  if (workspaceSocket?.readyState === WebSocket.OPEN) workspaceSocket.send('projects:refresh');
}
export function showUsageTree(open: boolean) {
  if (workspaceSocket?.readyState === WebSocket.OPEN) workspaceSocket.send(open ? 'usage:open' : 'usage:close');
}
export function watchUsage(notify: (value?: ServerUsage) => void) {
  const receive = (event: Event) => notify((event as CustomEvent<ServerUsage>).detail);
  changes.addEventListener('usage', receive);
  return () => changes.removeEventListener('usage', receive);
}

let respond: ((token: string, ready: boolean) => void) | undefined;
export function acknowledgeBranch(token: string, ready: boolean) {
  respond?.(token, ready);
}

let restartBlocked: (() => boolean) | undefined;
export function guardRestart(blocked: () => boolean) {
  restartBlocked = blocked;
  return () => { if (restartBlocked === blocked) restartBlocked = undefined; };
}

export function watchProject(id: number, refresh: () => void) {
  changes.addEventListener(String(id), refresh);
  return () => changes.removeEventListener(String(id), refresh);
}

export function subscribeWorkspace(
  client: ClientKind,
  receive: (snapshot: WorkspaceSnapshot) => void,
  disconnected: () => void,
  switchTo: (ticket: string) => void,
) {
  const url = new URL(routes.events, location.origin);
  url.protocol = 'ws:';
  url.searchParams.set('client', client);
  url.searchParams.set('viewer', viewer);
  url.searchParams.set('samples', '1');
  url.searchParams.set('usage', '1');
  url.searchParams.set('tree', 'panel');
  let socket: WebSocket | undefined;
  let retry: number | undefined;
  let firstSnapshot: number | undefined;
  let delay = 500;
  let suspended = false;

  let paused = false;
  function resumeInput() {
    if (paused) document.body.inert = false;
    paused = false;
  }
  function release() {
    resumeInput();
    window.clearTimeout(retry);
    window.clearTimeout(firstSnapshot);
    const previous = socket;
    if (workspaceSocket === previous) workspaceSocket = undefined;
    socket = undefined;
    respond = undefined;
    if (previous) {
      previous.onmessage = previous.onclose = null;
      previous.close();
    }
    changes.dispatchEvent(new Event('usage'));
  }

  function connect() {
    if (suspended || socket) return;
    window.clearTimeout(retry);
    const current = socket = new WebSocket(url);
    workspaceSocket = current;
    let last: WorkspaceSnapshot | undefined;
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
      const message = JSON.parse(event.data) as EventFrame | { switchTicket: string } | { restartCheck: string | null };
      if ('restartCheck' in message) {
        if (client !== 'web' || !message.restartCheck) return resumeInput();
        const blocked = !restartBlocked || restartBlocked() || document.body.inert;
        if (!blocked) document.body.inert = paused = true;
        current.send(message.restartCheck + (blocked ? ':blocked' : ':ready'));
        return;
      }
      if ('usage' in message) {
        changes.dispatchEvent(new CustomEvent('usage', { detail: message.usage }));
        return;
      }
      if ('switchTicket' in message) {
        switchTo(message.switchTicket);
        return;
      }
      if ('invalidate' in message) {
        changes.dispatchEvent(new Event(String(message.invalidate)));
        return;
      }
      if ('samples' in message) {
        if (!last) return reconnect();
        const changes = new Map(message.samples.map(sample => [sample.id, sample]));
        const projects = last.projects.map(project => {
          const sample = changes.get(project.id);
          if (!sample) return project;
          changes.delete(project.id);
          // JSON omits undefined fields when a listener goes away.
          return { ...project, pid: undefined, memory: undefined, url: undefined, task: undefined, ...sample };
        });
        if (changes.size) return reconnect();
        last = { ...last, projects };
      } else {
        const review = message.review ?? last?.review;
        if (!review) return reconnect();
        last = { ...message, review };
      }
      window.clearTimeout(firstSnapshot);
      delay = 500;
      respond = (token, ready) => {
        if (current === socket && last?.branchCheck?.token === token && current.readyState === WebSocket.OPEN)
          current.send(token + (ready ? ':ready' : ':blocked'));
      };
      receive(last);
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
