import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { routes } from '@twist/core';
import type { ClientKind, PreferenceChange, WorkspaceSnapshot } from '@twist/types';

export function useWorkspace(client: ClientKind) {
  const [state, setState] = useState<WorkspaceSnapshot>();
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');

  useEffect(() => {
    const url = new URL(routes.events, location.origin);
    url.protocol = 'ws:';
    url.searchParams.set('client', client);
    let active = true;
    let socket: WebSocket;
    let retry: number | undefined;
    let delay = 500;

    function connect() {
      const current = socket = new WebSocket(url);
      current.onmessage = event => {
        if (!active || current !== socket) return;
        setState(JSON.parse(event.data) as WorkspaceSnapshot);
        setConnection('connected');
        delay = 500;
      };
      current.onclose = () => {
        if (!active || current !== socket) return;
        setConnection('disconnected');
        retry = window.setTimeout(connect, delay);
        delay = Math.min(10000, delay * 2);
      };
    }
    connect();
    return () => {
      active = false;
      window.clearTimeout(retry);
      socket.close();
    };
  }, [client]);

  const update = useMutation({
    mutationFn: async (change: PreferenceChange) => {
      const result = await fetch(routes.preferences, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1' },
        body: JSON.stringify(change),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (!result.ok) throw new Error(String(result.status));
    },
    retry: false,
    networkMode: 'always',
  });

  return { state, connection, update };
}
