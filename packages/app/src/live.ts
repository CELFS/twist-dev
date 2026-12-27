import { useEffect, useEffectEvent } from 'react';
import { watchProject } from '@twist/client';

// Coalesce invalidations during a read, including focus and visibility changes.
export function useLiveRead(id: number | undefined, key: string, read: (signal: AbortSignal) => Promise<void>, poll = true) {
  const load = useEffectEvent(read);
  useEffect(() => {
    if (!id) return;
    let active: AbortController | undefined;
    let again = false;
    let closed = false;
    async function refresh() {
      if (document.hidden || closed) return;
      if (active) { again = true; return; }
      active = new AbortController();
      try { await load(active.signal); }
      finally {
        active = undefined;
        if (again) { again = false; void refresh(); }
      }
    }
    const stop = watchProject(id, refresh);
    const interval = poll ? window.setInterval(refresh, 8000) : undefined;
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    void refresh();
    return () => {
      closed = true;
      active?.abort();
      stop();
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [id, key, poll]);
}
