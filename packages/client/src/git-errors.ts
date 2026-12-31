import { useSyncExternalStore } from 'react';

export class GitRequestError extends Error {}

interface Failure { id: number; key: string; diagnostic?: string }
const pending: Failure[] = [];
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Publish once at the request boundary, independent of the number of query observers.
export function reportGitError(id: number, error: unknown, diagnostic?: string) {
  if (error instanceof GitRequestError) return;
  const key = error instanceof Error ? error.message : String(error);
  pending.push({ id, key, diagnostic });
  for (const listener of listeners) listener();
}

export function useGitError() {
  const failure = useSyncExternalStore(subscribe, () => pending[0]);
  return { failure, dismiss() {
    if (!failure || pending[0] !== failure) return;
    pending.shift();
    for (const listener of listeners) listener();
  } };
}
