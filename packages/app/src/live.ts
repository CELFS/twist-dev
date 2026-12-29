import { useEffect, useEffectEvent } from 'react';
import { watchProject } from '@twist/client';

// One subscription and polling clock per project, regardless of expanded folder count.
const readers = new Map<number, { all: Set<() => void>; polled: Set<() => void>; stop: () => void; interval?: number }>();
function subscribe(id: number, refresh: () => void, poll: boolean) {
  let group = readers.get(id);
  if (!group) {
    const all = new Set<() => void>();
    const notify = () => all.forEach(read => read());
    const off = watchProject(id, notify);
    window.addEventListener('focus', notify);
    document.addEventListener('visibilitychange', notify);
    group = { all, polled: new Set(), stop() {
      off();
      window.removeEventListener('focus', notify);
      document.removeEventListener('visibilitychange', notify);
    } };
    readers.set(id, group);
  }
  const { all, polled } = group;
  all.add(refresh);
  if (poll) {
    if (!polled.size) group.interval = window.setInterval(() => polled.forEach(read => read()), 8000);
    polled.add(refresh);
  }
  return () => {
    all.delete(refresh);
    if (polled.delete(refresh) && !polled.size) window.clearInterval(group.interval);
    if (!all.size) { group.stop(); readers.delete(id); }
  };
}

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
    const stop = subscribe(id, refresh, poll);
    void refresh();
    return () => {
      closed = true;
      active?.abort();
      stop();
    };
  }, [id, key, poll]);
}
