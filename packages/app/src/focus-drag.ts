import { useEffect, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import type { Project } from '@twist/types';
import { dropEdge } from './project-groups';

const holdMs = 250;

export function moveFocus(order: number[], visible: Set<number>, from: number, to: number, after: boolean) {
  if (from === to || !visible.has(from) || !visible.has(to)) return;
  const rows = order.filter(id => visible.has(id) && id !== from);
  rows.splice(rows.indexOf(to) + Number(after), 0, from);
  // Keep the slots of projects outside this workspace untouched.
  let index = 0;
  const next = order.map(id => visible.has(id) ? rows[index++]! : id);
  if (next.some((id, i) => order[i] !== id)) return next;
}

function edge(event: DragEvent) {
  const rect = event.currentTarget.getBoundingClientRect();
  return dropEdge((event.clientY - rect.top) / rect.height);
}

export function useFocusDrag(order: number[], projects: Project[], disabled: boolean,
  save: (before: number[], ids: number[]) => void) {
  const press = useRef<{ id: number; at: number } | undefined>(undefined);
  const [drag, start] = useState<{ from: number; before: number[] }>();
  const [drop, mark] = useState<{ id: number; edge: ReturnType<typeof edge> }>();
  const enabled = !disabled && projects.length > 1;
  const visible = projects.map(p => p.id);
  function clear() {
    press.current = undefined;
    start(undefined);
    mark(undefined);
  }
  useEffect(clear, [enabled, visible.join(), order.join()]);
  function markTarget(id: number, event: DragEvent) {
    if (!enabled || !drag || drag.from === id) return;
    event.preventDefault();
    const side = edge(event);
    if (drop?.id !== id || drop.edge !== side) mark({ id, edge: side });
  }
  return (id: number) => ({
    draggable: enabled,
    'data-moving': drag?.from === id || undefined,
    'data-drop': drop?.id === id ? drop.edge : undefined,
    onPointerDownCapture(event: PointerEvent) {
      const target = event.target as Element;
      press.current = enabled && event.isPrimary && event.button === 0 && !event.ctrlKey &&
        event.currentTarget.contains(target) && !target.closest('button:not(.project-name), input, a, [role="button"]')
        ? { id, at: performance.now() } : undefined;
    },
    onPointerUp() { press.current = undefined; },
    onDragStart(event: DragEvent) {
      const held = press.current;
      press.current = undefined;
      // Chromium can reuse the press timestamp for dragstart, even after a long hold.
      if (!enabled || held?.id !== id || performance.now() - held.at < holdMs) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-twist-project', String(id));
      start({ from: id, before: order });
    },
    onDragEnter(event: DragEvent) { markTarget(id, event); },
    onDragOver(event: DragEvent) { markTarget(id, event); },
    onDragLeave(event: DragEvent) {
      if (drop?.id === id && !event.currentTarget.contains(event.relatedTarget as Node | null)) mark(undefined);
    },
    onDrop(event: DragEvent) {
      if (!enabled || !drag) return;
      event.preventDefault();
      clear();
      const next = moveFocus(drag.before, new Set(visible), drag.from, id, edge(event) === 'after');
      if (next) save(drag.before, next);
    },
    onDragEnd: clear,
  });
}
