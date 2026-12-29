import { setTimeout as wait } from 'node:timers/promises';
import { parseReview, validPreviewPath } from '@twist/core';
import type { PreviewTask, Project, ReviewAction } from '@twist/types';
import type { openPreferences } from './preferences.ts';
import { ProjectError } from './directories.ts';

type Target = Pick<Project, 'id' | 'version'>;
type Step = (target: Target, path: string, first: boolean, current: () => boolean, foreground: boolean) => Promise<boolean>;

export function saveReview(storage: ReturnType<typeof openPreferences>, action: Extract<ReviewAction, { action: 'saveReview' }>) {
  if (storage.review().revision !== action.revision) throw new ProjectError('reviewChanged');
  let config;
  try { config = parseReview(action.config); }
  catch { throw new ProjectError('invalidReview'); }
  const ids = new Set(storage.projects.entries().filter(p => !p.parent).map(p => p.id));
  for (const [key, id] of Object.entries(action.bindings)) {
    if (!config.sites.some(site => site.id === key) || !ids.delete(id)) throw new ProjectError('reviewBinding');
  }
  storage.saveReview({ config, bindings: action.bindings, revision: action.revision + 1 });
}

// Only readiness checks wait. No project lock is held between probes.
export function createPreviews(snapshot: () => Project[], broadcast: () => void, step: Step,
  stop: (id: number) => Promise<void>) {
  const tasks = new Map<number, PreviewTask>();
  const waiting: { task: PreviewTask; target: Target; path: string; foreground: boolean }[] = [];
  let active = 0;
  let closed = false;
  const lifetime = new AbortController();

  function finish(task: PreviewTask, error?: unknown) {
    if (tasks.get(task.id) !== task) return;
    if (error) {
      task.state = 'failed';
      task.error = error instanceof ProjectError ? error.message : 'projectFailed';
    } else tasks.delete(task.id);
    broadcast();
  }

  async function work({ task, target, path, foreground }: typeof waiting[number]) {
    const current = () => tasks.get(task.id) === task;
    const deadline = Date.now() + 90000;
    let first = true;
    task.state = 'starting';
    broadcast();
    try {
      while (current()) {
        if (await step(target, path, first, current, foreground)) break;
        first = false;
        if (Date.now() >= deadline) throw new ProjectError('previewTimeout');
        await wait(500, undefined, { signal: lifetime.signal });
      }
      finish(task);
    } catch (error) { finish(task, error); }
    finally {
      active--;
      pump();
    }
  }

  function pump() {
    while (!closed && active < 2 && waiting.length) {
      const entry = waiting.shift()!;
      if (tasks.get(entry.task.id) !== entry.task) continue;
      active++;
      void work(entry);
    }
  }

  return {
    read: () => [...tasks.values()],
    cancel(id: number) {
      if (tasks.delete(id)) broadcast();
    },
    retain(ids: Set<number>) {
      for (const id of tasks.keys()) if (!ids.has(id)) tasks.delete(id);
    },
    submit(action: Exclude<ReviewAction, { action: 'saveReview' }>) {
      if (closed) throw new ProjectError('busy');
      const projects = new Map(snapshot().map(p => [p.id, p]));
      if (action.action === 'stopSelected') {
        for (const id of action.ids) {
          const p = projects.get(id);
          if (!p || p.state === 'installing' || tasks.get(id)?.state === 'stopping') continue;
          const task: PreviewTask = { id, state: 'stopping' };
          tasks.set(id, task);
          void stop(id).then(() => finish(task), error => finish(task, error));
        }
        broadcast();
        return;
      }
      const path = action.action !== 'startSelected' ? action.path : '';
      if (action.action !== 'startSelected' && !validPreviewPath(path)) throw new ProjectError('invalidPreview');
      const seen = new Set<number>();
      for (const { id, version } of action.targets) {
        const p = projects.get(id);
        if (!p?.port || p.version !== version || seen.has(id) ||
          (p.parent && (action.action === 'startSelected' || action.targets.length !== 1))) throw new ProjectError('outdated');
        if (tasks.has(id) && tasks.get(id)?.state !== 'failed') throw new ProjectError('previewBusyProject');
        seen.add(id);
      }
      for (const target of action.targets) {
        const task: PreviewTask = { id: target.id, state: 'queued' };
        tasks.set(task.id, task);
        waiting.push({ task, target, path, foreground: action.action === 'previewForeground' });
      }
      broadcast();
      pump();
    },
    cancelAll() {
      tasks.clear();
      waiting.length = 0;
      broadcast();
    },
    close() {
      closed = true;
      lifetime.abort();
      tasks.clear();
      waiting.length = 0;
    },
  };
}
