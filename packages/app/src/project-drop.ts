import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { Selection } from '@twist/types';
import { tabDragType } from './file-order';

type Dropped = Selection & { workspace: boolean };
declare global {
  interface Window { twistProjectDrop?: { take(): Promise<Dropped | null> | null } }
}

function external(data: DataTransfer | null) {
  return !!data?.types.includes('Files') && !data.types.includes('application/x-twist-project') && !data.types.includes(tabDragType);
}

export async function takeProjects() {
  if (!window.twistProjectDrop) throw new Error('dropPickerOnly');
  // The preload bridge only accepts the original native event during dispatch.
  const selection = await window.twistProjectDrop.take();
  if (!selection?.folders.length) throw new Error('invalidDrop');
  return selection;
}

export function useFileDrop<T>(enabled: boolean, dialog: boolean, read: (data: DataTransfer) => Promise<T>,
  accept: (result: T) => void, failed?: () => void) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ticket = useRef(0);
  const pending = useRef(false);
  const depth = useRef(0);
  const area = useRef<Element | null>(null);
  function clear() {
    depth.current = 0;
    area.current = null;
    setOver(false);
  }
  useEffect(() => {
    function prevent(event: globalThis.DragEvent) {
      if (external(event.dataTransfer)) event.preventDefault();
      if (area.current && !area.current.contains(event.target as Node)) clear();
    }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') clear(); }
    window.addEventListener('dragover', prevent, true);
    window.addEventListener('drop', prevent, true);
    window.addEventListener('drop', clear, true);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('blur', clear);
    window.addEventListener('keydown', escape, true);
    return () => {
      ticket.current++;
      window.removeEventListener('dragover', prevent, true);
      window.removeEventListener('drop', prevent, true);
      window.removeEventListener('drop', clear, true);
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('blur', clear);
      window.removeEventListener('keydown', escape, true);
    };
  }, []);
  useEffect(() => {
    ticket.current++;
    pending.current = false;
    clear();
    setBusy(false);
    if (!enabled) setError('');
  }, [enabled, dialog]);
  function target(event: DragEvent) {
    if (!external(event.dataTransfer)) return false;
    event.preventDefault();
    event.stopPropagation();
    return enabled && !pending.current && (dialog ? !!(event.target as Element).closest('[role="dialog"]') :
      event.currentTarget.contains(event.target as Node));
  }
  function highlight(event: DragEvent) {
    area.current = dialog ? (event.target as Element).closest('[role="dialog"]') : event.currentTarget;
    event.dataTransfer.dropEffect = 'copy';
    setOver(true);
  }
  async function load(source: () => Promise<T>) {
    if (!enabled || pending.current) return;
    const id = ++ticket.current;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await source();
      if (id === ticket.current) accept(result);
    } catch (reason) {
      if (id !== ticket.current) return;
      failed?.();
      const key = reason instanceof Error && reason.message;
      setError(key === 'dropPickerOnly' || key === 'workspaceInvalid' ? key : 'invalidDrop');
    } finally {
      if (id === ticket.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }
  return {
    error, busy, over, load, clearError: () => setError(''),
    handlers: {
      onDragEnterCapture(event: DragEvent) {
        if (!target(event)) return;
        depth.current++;
        highlight(event);
      },
      onDragOverCapture(event: DragEvent) {
        if (target(event)) highlight(event);
      },
      onDragLeaveCapture(event: DragEvent) {
        // Moving between children of a portal can yield a null relatedTarget.
        depth.current = Math.max(0, depth.current - 1);
        if (event.relatedTarget instanceof Node && area.current?.contains(event.relatedTarget)) return;
        if (!depth.current || event.relatedTarget) clear();
      },
      onDropCapture(event: DragEvent) {
        clear();
        if (target(event)) void load(() => read(event.dataTransfer));
      },
    },
  };
}
