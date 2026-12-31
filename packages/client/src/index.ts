import { GitRequestError, reportGitError, startGitProgress } from './git-errors.ts';
export { GitRequestError, reportGitError, useGitError, useGitOperations } from './git-errors.ts';
import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { routes } from '@twist/core';
import type { ClientKind, Layout, PreferenceChange, ProjectAction, Selection, WorkspaceSnapshot } from '@twist/types';
import { subscribeWorkspace } from './connection.ts';
export { watchUsage, showUsageTree, refreshProjects } from './connection.ts';

export function useProjectAction() {
  return useMutation({
    mutationFn: async (action: ProjectAction): Promise<Selection | null> => {
      const result = await fetch(routes.projects, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1' },
        body: JSON.stringify(action),
        redirect: 'error',
        signal: AbortSignal.timeout(action.action === 'choose' ? 125000 : 30000),
      }).catch(() => { throw new Error('projectFailed'); });
      if (result.status === 409) throw new Error((await result.json()).error);
      if (!result.ok) throw new Error('projectFailed');
      return result.status === 204 ? null : result.json();
    },
    retry: false,
    networkMode: 'always',
  });
}

export function useWorkspace(client: ClientKind) {
  const [state, setState] = useState<WorkspaceSnapshot>();
  const [ticket, setTicket] = useState<string>();
  useEffect(() => {
    if (client !== 'web') return;
    function check() {
      const token = /^#switch=([a-f0-9]{48})$/.exec(location.hash)?.[1];
      if (!token) return;
      history.replaceState(history.state, '', location.pathname + location.search);
      setTicket(token);
    }
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [client]);
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const observed = useRef(-1);
  const epoch = useRef(0);
  const [layouts, setLayouts] = useState<{ patch: Partial<Layout>; revision?: number }[]>([]);

  useEffect(() => subscribeWorkspace(client, snapshot => {
    // An older workspace frame must not roll back a resize already confirmed by SQLite.
    if (snapshot.preferencesRevision < observed.current) return;
    const reconnecting = observed.current === -1;
    if (observed.current !== snapshot.preferencesRevision) {
      observed.current = snapshot.preferencesRevision;
      setLayouts(queue => queue.filter(item => !item.revision || (!reconnecting && item.revision > snapshot.preferencesRevision)));
    }
    setState(snapshot);
    setConnection('connected');
  }, () => {
    epoch.current++;
    // Keep the last drag visible until a new connection sends its authoritative layout.
    observed.current = -1;
    setConnection('disconnected');
  }, setTicket), [client]);

  const update = useMutation({
    mutationKey: ['preferences'],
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
      return Number(result.headers.get('X-Twist-Revision'));
    },
    retry: false,
    networkMode: 'always',
  });

  // The PATCH response and the corresponding WebSocket snapshot can arrive in either order.
  function saveLayout(change: Partial<Layout>) {
    const epochAtSave = epoch.current;
    const patch = { ...change };
    setLayouts(queue => [...queue, { patch }]);
    void update.mutateAsync({ layout: patch }).catch(() => 0).then(revision => {
      const waiting = revision > 0 && (observed.current === -1 || (epochAtSave === epoch.current && revision > observed.current));
      setLayouts(queue => waiting ? queue.map(item => item.patch === patch ? { patch, revision } : item)
        : queue.filter(item => item.patch !== patch));
    });
  }
  return { state, connection, update, ticket, saveLayout, pendingLayouts: layouts.map(item => item.patch) };
}

export { consoleAction, connectStream, type StreamWrite } from './console.ts';
export { watchProject, acknowledgeBranch, guardRestart } from './connection.ts';

type GitProgress = ReturnType<typeof startGitProgress>;
type GitRequest = <T>(payload: Record<string, string>) => Promise<T>;

export async function runGitWrite<T>(id: number, title: string | undefined, target: string | undefined,
  work: (request: GitRequest) => Promise<T>) {
  const progress = title ? startGitProgress(id, title, target) : undefined;
  try {
    return await work(payload => workspaceRequest(routes.git, id, payload, undefined, progress));
  } catch (error) {
    if (!progress || error instanceof GitRequestError) throw error;
    const key = (error as Error).message;
    progress.fail(key);
    throw new GitRequestError(key);
  }
}

// Live queries also run on focus, project events and after writes. Only an explicit
// refresh should promote their inline error to a dialog.
const shownReadErrors = new WeakSet<Error>();
export async function refreshGit(id: number, ...reads: Promise<{ error: Error | null }>[]) {
  const failure = (await Promise.all(reads)).find(result => result.error)?.error;
  if (!failure || shownReadErrors.has(failure)) return;
  shownReadErrors.add(failure);
  if (failure instanceof GitRequestError) reportGitError(id, failure.message, failure.diagnostic);
  else reportGitError(id, failure);
}

export function readGit<T>(id: number, payload: Record<string, string>, signal: AbortSignal) {
  return workspaceRequest<T>(routes.git, id, payload, signal, 'background');
}

export async function workspaceRequest<T>(route: typeof routes.git | typeof routes.files | typeof routes.search, id: number,
  payload: Record<string, string>, signal?: AbortSignal, feedback?: GitProgress | 'background'): Promise<T> {
  const progress = feedback === 'background' ? undefined : feedback;
  const stream = !!progress && !payload.action?.startsWith('view');
  if (progress) signal = progress.prepare(stream);
  function fail(key: string, diagnostic?: string): never {
    if (route !== routes.git) throw new Error(key);
    if (progress) progress.fail(key, diagnostic);
    else if (!signal?.aborted && feedback !== 'background') reportGitError(id, key, diagnostic);
    throw new GitRequestError(key, diagnostic);
  }
  const response = await fetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1', ...(stream && { Accept: 'application/x-ndjson' }) },
    body: JSON.stringify({ ...payload, id: String(id) }),
    redirect: 'error', signal,
  }).catch(error => {
    if (route !== routes.git) throw new Error('fileFailed');
    return fail(error.name, error.message);
  });
  if (response.status === 409) {
    const { error, diagnostic } = await response.json();
    fail(error, diagnostic);
  }
  if (!response.ok) {
    if (route !== routes.git) throw new Error('fileFailed');
    fail('HTTP', 'HTTP ' + response.status);
  }
  if (stream) return progress.receive<T>(response);
  return response.json();
}
