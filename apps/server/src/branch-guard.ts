import { randomBytes } from 'node:crypto';
import type { WebSocket } from 'ws';
import type { ClientKind } from '@twist/types';
import { ProjectError } from './directories.ts';

// Clients acknowledge only after making the affected checkout read-only. No draft text leaves the window.
export function branchGuard(clients: Map<WebSocket, ClientKind>, broadcast: () => void, transferring: () => boolean) {
  let active: { id: number; token: string; restorePaths?: string[] } | undefined;
  let reply: ((socket: WebSocket, ready: boolean) => void) | undefined;
  return {
    current: () => active,
    receive(socket: WebSocket, data: string) {
      if (!active || data.length > 128) return;
      if (data === active.token + ':ready') reply?.(socket, true);
      if (data === active.token + ':blocked') reply?.(socket, false);
    },
    async run<T>(id: number, work: (verify: () => void) => Promise<T>, restorePaths?: string[]) {
      if (active || !clients.size || transferring()) throw new ProjectError('branchClients');
      const peers = [...clients.keys()];
      const pending = new Set(peers);
      let blocked = false;
      const verify = () => {
        if (blocked || transferring() || clients.size !== peers.length ||
          peers.some(socket => !clients.has(socket) || socket.readyState !== socket.OPEN)) throw new ProjectError('branchClients');
      };
      active = { id, token: randomBytes(24).toString('hex'), restorePaths };
      let timer: NodeJS.Timeout | undefined;
      try {
        await new Promise<void>((resolve, reject) => {
          timer = setTimeout(() => reject(new ProjectError('branchClients')), 4000);
          reply = (socket, ready) => {
            if (!ready) {
              blocked = true;
              reject(new ProjectError(restorePaths ? 'restoreDrafts' : 'branchDrafts'));
            } else if (pending.delete(socket) && !pending.size) resolve();
          };
          broadcast();
        });
        clearTimeout(timer);
        verify();
        return await work(verify);
      } finally {
        clearTimeout(timer);
        reply = undefined;
        active = undefined;
        broadcast();
      }
    },
  };
}
