import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { Selection } from '@twist/types';

type Dropped = Selection & { workspace: boolean };
declare global {
  interface Window { twistProjectDrop?: { take(): Promise<Dropped | null> | null } }
}

function external(data: DataTransfer | null) {
  return !!data?.types.includes('Files') && !data.types.includes('application/x-twist-project');
}

export function useProjectDrop(enabled: boolean, dialog: boolean, accept: (selection?: Dropped) => void) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ticket = useRef(0);
  const pending = useRef(false);
  useEffect(() => {
    function prevent(event: globalThis.DragEvent) {
      if (external(event.dataTransfer)) event.preventDefault();
    }
    function clear() { setOver(false); }
    window.addEventListener('dragover', prevent, true);
    window.addEventListener('drop', prevent, true);
    window.addEventListener('drop', clear, true);
    window.addEventListener('dragend', clear);
    return () => {
      ticket.current++;
      window.removeEventListener('dragover', prevent, true);
      window.removeEventListener('drop', prevent, true);
      window.removeEventListener('drop', clear, true);
      window.removeEventListener('dragend', clear);
    };
  }, []);
  useEffect(() => {
    if (!enabled) {
      ticket.current++;
      pending.current = false;
      setOver(false);
      setBusy(false);
    }
  }, [enabled]);
  function target(event: DragEvent) {
    if (!external(event.dataTransfer)) return false;
    event.preventDefault();
    event.stopPropagation();
    return enabled && !pending.current && (dialog ? !!(event.target as Element).closest('[role="dialog"]') :
      event.currentTarget.contains(event.target as Node));
  }
  return {
    error, busy, over, clearError: () => setError(''),
    handlers: {
      onDragOverCapture(event: DragEvent) {
        if (!target(event)) return;
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      },
      onDragLeaveCapture(event: DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      },
      async onDropCapture(event: DragEvent) {
        if (!target(event)) return;
        const id = ++ticket.current;
        pending.current = true;
        setBusy(true);
        setError('');
        const bridge = window.twistProjectDrop;
        let result: Dropped | null = null;
        try { result = await bridge?.take() ?? null; }
        catch { result = null; }
        if (ticket.current !== id) return;
        pending.current = false;
        setBusy(false);
        accept(result ?? undefined);
        if (!result) setError(bridge ? 'invalidDrop' : 'dropPickerOnly');
      },
    },
  };
}
