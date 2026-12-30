import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { Note, NoteBlock } from '@twist/types';
import { notes } from './notebook';
import { dateKey } from './report';
import { imageBlock } from './note-blocks';

type Draft = { note: Note; token: string };
type Content = Pick<Note, 'blocks' | 'kind' | 'done'>;
type Typing = { index: number; type: string; caret: number };
type Snapshot = Draft & { dirty: boolean; saving: boolean; images: boolean; error: string };
const pending = new Map<string, ReturnType<typeof session>>();
const mounted = new Map<string, ReturnType<typeof session>>();
const observers = new Set<() => void>();
export function useRecordPending() {
  return useSyncExternalStore(watch, () => pending.size > 0);
}
function watch(notify: () => void) {
  observers.add(notify);
  return () => { observers.delete(notify); };
}
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
export const hasContent = (note: Note) => !!note.title.trim() || note.blocks.some(b => b.value.trim());
export const isTask = (block: NoteBlock) => block.kind === 'task' || block.kind === 'checked';

function session(key: string, project: number, existing?: Note) {
  function fresh(): Snapshot {
    return { token: token(), dirty: false, saving: false, images: false, error: '',
      note: { project, id: 0, revision: 0, kind: 'work', title: '', check: '', version: '', original: '',
        done: false, day: dateKey(new Date()), steps: [], template: 0, blocks: [{ kind: 'text', value: '' }] } };
  }
  const editable = (note: Note): Note => note.blocks.length ? note : { ...note, blocks: [{ kind: 'text', value: '' }] };
  let state = fresh();
  if (existing) state.note = editable(existing);
  try {
    const raw = sessionStorage.getItem(key);
    const saved: Draft | null = raw && JSON.parse(raw);
    if (saved?.note.project === project && saved.token && Array.isArray(saved.note.blocks))
      state = { ...state, ...saved, dirty: true };
  } catch {}
  let baseline = existing;
  let composing = false;
  const past: Content[] = [];
  const future: Content[] = [];
  let typing: Typing | undefined;
  function content(): Content {
    // Share immutable blocks, including screenshots. Never rewind the saved id or revision.
    const { blocks, kind, done } = state.note;
    return { blocks, kind, done };
  }
  function resetHistory() {
    past.length = future.length = 0;
    typing = undefined;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  function emit(patch: Partial<Snapshot>) {
    state = { ...state, ...patch };
    if (state.dirty || state.saving || state.images) pending.set(key, api);
    else if (pending.get(key) === api) pending.delete(key);
    for (const notify of observers) notify();
    for (const notify of listeners) notify();
  }
  function backup() {
    try {
      if (state.dirty) sessionStorage.setItem(key, JSON.stringify({ note: state.note, token: state.token }));
      else sessionStorage.removeItem(key);
    } catch {
      // Keep the in-memory draft and unload guard when the image exceeds the session quota.
      try { sessionStorage.removeItem(key); } catch {}
    }
  }
  function schedule() {
    clearTimeout(timer);
    if (state.dirty && !composing && !state.error) timer = setTimeout(() => void flush(), 450);
  }
  async function flush(): Promise<boolean> {
    clearTimeout(timer);
    if (state.saving || state.images || composing) return false;
    if (!state.dirty) return true;
    const { note, token } = state;
    if (!note.id && !hasContent(note)) return false;
    if (note.blocks.some(b => b.kind !== 'image' && b.value.length > 200000) ||
      new Blob([JSON.stringify(note)]).size > 20 * 1024 * 1024) {
      emit({ error: 'recordLength' });
      return false;
    }
    emit({ saving: true, error: '' });
    try {
      const result = await notes<{ id: number; revision: number }>({ action: 'record', token,
        note: { ...note, blocks: note.blocks.filter(b => b.value.trim()) } });
      // Edits during a write keep their content and inherit only the confirmed identity.
      const dirty = state.note !== note;
      if (existing && result.id === existing.id) baseline = { ...note, ...result };
      emit({ note: { ...state.note, ...result }, saving: false, dirty });
      backup();
      if (dirty) schedule();
      return !dirty;
    } catch (error) {
      emit({ saving: false, error: error instanceof Error && error.message === 'reviewChanged' ? 'recordConflict' : 'noteError' });
      return false;
    }
  }
  function apply(patch: Partial<Content>) {
    const note = { ...state.note, ...patch };
    if (!note.id && !state.saving) note.day = dateKey(new Date());
    emit({ note, dirty: state.saving || !!note.id || hasContent(note),
      error: state.error === 'recordConflict' ? state.error : '' });
    if (!composing) { backup(); schedule(); }
  }
  function change(patch: Partial<Content>, input?: Typing) {
    const previous = typing;
    typing = input;
    const old = input && state.note.blocks[input.index];
    const next = input && patch.blocks?.[input.index];
    const continuous = input && previous && previous.index === input.index && previous.type === input.type &&
      old && next && (composing || (input.type === 'insertText' || input.type === 'deleteContentBackward') &&
        previous.caret + next.value.length - old.value.length === input.caret ||
        input.type === 'deleteContentForward' && previous.caret === input.caret);
    if (!continuous) past.push(content());
    future.length = 0;
    apply(patch);
  }
  function restore(from: Content[], to: Content[]) {
    if (state.images || composing) return;
    const value = from.pop();
    if (!value) return;
    typing = undefined;
    to.push(content());
    apply(value);
  }
  const api = {
    get: () => state,
    subscribe(notify: () => void) {
      mounted.set(key, api);
      listeners.add(notify);
      if (state.dirty && !state.error) schedule();
      return () => {
        listeners.delete(notify);
        if (!listeners.size) {
          if (mounted.get(key) === api) mounted.delete(key);
          composing = false;
          backup();
          if (state.dirty && !state.error) void flush();
        }
      };
    },
    change, flush,
    canUndo: () => !!past.length && !state.images,
    canRedo: () => !!future.length && !state.images,
    undo: () => restore(past, future),
    redo: () => restore(future, past),
    endTyping() { typing = undefined; },
    compose(active: boolean) {
      typing = undefined;
      composing = active;
      if (!active) { backup(); schedule(); }
    },
    refresh(note: Note) {
      if (!state.dirty && !state.saving && !state.images && !composing &&
          note.id === state.note.id && note.revision > state.note.revision) api.reset(note);
    },
    async keep() {
      if (!state.dirty || state.saving || state.images || composing) return false;
      const { title, blocks } = state.note;
      const next = fresh();
      resetHistory();
      emit({ ...next, dirty: true, note: { ...next.note, title, blocks, kind: 'private' } });
      backup();
      return flush();
    },
    reset(note = baseline) {
      if (state.saving || state.images || composing) return;
      clearTimeout(timer);
      baseline = note;
      resetHistory();
      const next = fresh();
      emit(note ? { ...next, note: editable(note) } : next);
      backup();
    },
    async attach(files: File[]) {
      if (state.images || !files.length) return;
      emit({ images: true });
      try {
        const added: NoteBlock[] = [];
        if (files.length + state.note.blocks.length > 200) throw new Error();
        for (const file of files) {
          added.push(await imageBlock(file));
          if ([...state.note.blocks, ...added].reduce((sum, b) => sum + b.value.length, 0) > 20 * 1024 * 1024) throw new Error();
        }
        change({ blocks: [...state.note.blocks, ...added] });
      } finally {
        emit({ images: false });
        schedule();
      }
    },
  };
  return api;
}

export function useRecordDraft(project: number, path: string, existing?: Note) {
  const [store] = useState(() => {
    const key = 'twist.records.' + JSON.stringify(existing ? [project, path, existing.id] : [project, path]);
    return mounted.get(key) ?? pending.get(key) ?? session(key, project, existing);
  });
  const state = useSyncExternalStore(store.subscribe, store.get);
  const busy = state.dirty || state.images || state.saving;
  useLayoutEffect(() => {
    if (existing) store.refresh(existing);
  }, [store, existing]);
  return { store, state, busy };
}
