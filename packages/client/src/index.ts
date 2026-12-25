import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { routes } from '@twist/core';
import type { ClientKind, PreferenceChange, WorkspaceSnapshot } from '@twist/types';
import { subscribeWorkspace } from './connection.ts';

export function useWorkspace(client: ClientKind) {
  const [state, setState] = useState<WorkspaceSnapshot>();
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');

  useEffect(() => subscribeWorkspace(client, snapshot => {
    setState(snapshot);
    setConnection('connected');
  }, () => setConnection('disconnected')), [client]);

  const update = useMutation({
    scope: { id: 'preferences' },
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
