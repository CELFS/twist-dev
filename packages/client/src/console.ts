import { viewer } from './connection.ts';
import { routes } from '@twist/core';
import type { ConsoleAction, ConsoleFrame, StreamTarget } from '@twist/types';

export async function consoleAction(data: ConsoleAction, signal?: AbortSignal): Promise<{ session?: string; ticket?: string; confirm?: 'checked' | 'required' }> {
  const response = await fetch(routes.console, {
    method: 'POST', mode: 'same-origin', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1', 'X-Twist-Viewer': viewer },
    body: JSON.stringify(data), signal,
  }).catch(() => { throw new Error('consoleFailed'); });
  if (response.status === 409) throw new Error((await response.json()).error);
  if (!response.ok) throw new Error('consoleFailed');
  return response.json();
}

export type StreamWrite = (data: ['input', string] | ['resize', number, number] | ['ack', number]) => void;

export function connectStream(target: StreamTarget, receive: (frame: ConsoleFrame, send: StreamWrite) => void,
  status: (value: 'connecting' | 'connected' | 'disconnected' | 'consoleFailed') => void) {
  let generation = 0;
  let timer: number | undefined;
  let socket: WebSocket | undefined;
  let controller: AbortController | undefined;
  let delay = 400;
  let suspended = false;
  let finished = false;

  function release() {
    generation++;
    window.clearTimeout(timer);
    controller?.abort();
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close();
    }
    socket = undefined;
  }

  async function connect() {
    release();
    const key = generation;
    controller = new AbortController();
    const retry = () => {
      if (generation !== key || suspended) return;
      release();
      status('disconnected');
      timer = window.setTimeout(connect, delay);
      delay = Math.min(delay * 2, 8000);
    };
    timer = window.setTimeout(retry, 15000);
    try {
      const { ticket } = await consoleAction({ action: 'attach', ...target }, controller.signal);
      if (generation !== key || !ticket) return;
      const url = new URL(routes.stream, location.origin);
      url.searchParams.set('viewer', viewer);
      url.protocol = 'ws:';
      const current = socket = new WebSocket(url);
      const send: StreamWrite = data => {
        if (generation === key && current.readyState === WebSocket.OPEN) current.send(JSON.stringify(data));
      };
      current.onopen = () => {
        if (generation === key) current.send(JSON.stringify(ticket));
      };
      current.onmessage = event => {
        if (generation !== key) return;
        window.clearTimeout(timer);
        delay = 400;
        const frame = JSON.parse(event.data) as ConsoleFrame;
        if (frame.type === 'screen' || frame.type === 'logs' && frame.reset) status('connected');
        receive(frame, send);
        if (frame.type === 'exit') { finished = true; release(); }
      };
      current.onclose = retry;
    } catch (error) {
      if (generation !== key) return;
      if ((error as Error).message === 'outdated') {
        finished = true;
        release();
        status('consoleFailed');
      } else retry();
    }
  }

  function hide() { suspended = true; release(); }
  function resume() { if (suspended && !finished) { suspended = false; void connect(); } }
  function online() { if (!socket && !suspended && !finished) void connect(); }
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', resume);
  window.addEventListener('online', online);
  status('connecting');
  void connect();
  return () => {
    hide();
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', resume);
    window.removeEventListener('online', online);
  };
}
