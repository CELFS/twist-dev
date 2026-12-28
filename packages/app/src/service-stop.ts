import { useEffect, useRef, useState } from 'react';
import { consoleAction } from '@twist/client';
import type { Project, TerminalSession } from '@twist/types';

export function useServiceStop(sessions: TerminalSession[], projects: Project[]) {
  const pending = useRef(new Set<string>());
  const [requests, setRequests] = useState<Record<string, { fromTerminal: boolean; status: string }>>({});
  const active = new Map(sessions.filter(s => s.service && !s.exit).map(s => [s.project, s.id]));
  const stopping = new Set(projects.filter(p => p.state === 'stopping').map(p => p.id));
  const live = [...active.values()].join(',');
  useEffect(() => {
    const ids = new Set(active.values());
    setRequests(old => Object.keys(old).every(id => ids.has(id)) ? old :
      Object.fromEntries(Object.entries(old).filter(([id]) => ids.has(id))));
  }, [live]);

  return (id: number, expected?: string) => {
    const session = active.get(id);
    const busy = stopping.has(id) || !!session && requests[session]?.status === 'stopping';
    if (!session || (expected && session !== expected)) return { busy };
    return {
      session,
      busy,
      error: !busy && requests[session]?.fromTerminal === !!expected ? requests[session]?.status : undefined,
      async stop() {
        if (busy || pending.current.has(session)) return;
        pending.current.add(session);
        setRequests(old => ({ ...old, [session]: { fromTerminal: !!expected, status: 'stopping' } }));
        try {
          await consoleAction({ action: 'end', session });
          setRequests(old => {
            const next = { ...old };
            delete next[session];
            return next;
          });
        } catch (error) {
          setRequests(old => ({ ...old, [session]: { fromTerminal: !!expected, status: (error as Error).message } }));
          return (error as Error).message;
        } finally { pending.current.delete(session); }
      },
    };
  };
}
