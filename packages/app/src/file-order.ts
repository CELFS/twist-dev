import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { FileTab } from './file-tabs';

type Edge = { path: string; after: boolean };
export const tabDragType = 'application/x-twist-tab';

export function moveFile(tabs: FileTab[], path: string, edge: Edge) {
  const item = tabs.find(t => t.path === path);
  if (!item || path === edge.path) return tabs;
  const next = tabs.filter(t => t !== item);
  const at = next.findIndex(t => t.path === edge.path);
  if (at === -1) return tabs;
  next.splice(at + Number(edge.after), 0, item);
  return next;
}

export function useFileDrag(tabs: FileTab[], horizontal: boolean, disabled: boolean, reorder: (next: FileTab[]) => void) {
  const drag = useRef<string>(undefined);
  const frame = useRef<number>(undefined);
  const [edge, indicate] = useState<Edge>();
  function stopScroll() {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  }
  function cancel() {
    stopScroll();
    drag.current = undefined;
    indicate(undefined);
  }
  useEffect(() => {
    if (disabled) cancel();
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && drag.current) cancel();
    }
    window.addEventListener('dragend', cancel, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape, true);
    return () => {
      stopScroll();
      window.removeEventListener('dragend', cancel, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape, true);
    };
  }, [disabled]);

  function target(node: HTMLElement, point: number) {
    const items = [...node.querySelectorAll<HTMLElement>('[data-file]')];
    const before = items.find(item => {
      const box = item.getBoundingClientRect();
      return point < (horizontal ? box.left + box.width / 2 : box.top + box.height / 2);
    });
    const path = (before ?? items.at(-1))?.dataset.file;
    return path ? { path, after: !before } : undefined;
  }
  function accepts(event: DragEvent) {
    return !disabled && drag.current && event.dataTransfer.types.includes(tabDragType) && !event.dataTransfer.types.includes('Files');
  }
  return {
    edge,
    zone: {
      onDragOver(event: DragEvent<HTMLDivElement>) {
        if (!accepts(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const node = event.currentTarget;
        const point = horizontal ? event.clientX : event.clientY;
        stopScroll();
        function update() {
          const next = target(node, point);
          indicate(old => old?.path === next?.path && old?.after === next?.after ? old : next);
          if (!horizontal || !drag.current) return;
          const box = node.getBoundingClientRect();
          const direction = point < box.left + 24 ? -1 : point > box.right - 24 ? 1 : 0;
          const previous = node.scrollLeft;
          node.scrollLeft += direction * 8;
          if (previous !== node.scrollLeft) frame.current = requestAnimationFrame(update);
        }
        update();
      },
      onDragLeave(event: DragEvent<HTMLDivElement>) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        stopScroll();
        indicate(undefined);
      },
      onDrop(event: DragEvent<HTMLDivElement>) {
        if (!accepts(event)) return;
        event.preventDefault();
        const to = target(event.currentTarget, horizontal ? event.clientX : event.clientY);
        if (to) reorder(moveFile(tabs, drag.current!, to));
        cancel();
      },
    },
    handle(path: string) {
      return {
        draggable: !disabled && tabs.length > 1,
        onDragStart(event: DragEvent) {
          if (disabled || tabs.length < 2) return event.preventDefault();
          drag.current = path;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(tabDragType, 'move');
        },
        onDragEnd: cancel,
      };
    },
  };
}
