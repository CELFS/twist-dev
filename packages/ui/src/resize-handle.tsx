import { useEffect, useRef } from 'react';

export function ResizeHandle({ label, target, axis, reverse, value, min, max, disabled, onPreview, onCommit }: {
  label: string;
  target: string;
  axis: 'x' | 'y';
  reverse: boolean;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onPreview: (size: number | null) => void;
  onCommit: (size: number) => void;
}) {
  const drag = useRef<{ id: number; node: HTMLElement; origin: number; size: number; next: number; shown: number; frame?: number } | null>(null);
  function cancel() {
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    if (current.frame !== undefined) cancelAnimationFrame(current.frame);
    if (current.node.hasPointerCapture(current.id)) current.node.releasePointerCapture(current.id);
    onPreview(null);
  }
  useEffect(() => cancel, [disabled, axis, target]);
  const direction = reverse ? -1 : 1;
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n)));
  function measure(event: React.PointerEvent) {
    const start = drag.current!;
    const position = axis === 'x' ? event.clientX : event.clientY;
    return clamp(start.size + (position - start.origin) * direction);
  }
  return (
    <div role="separator" aria-label={label} aria-controls={target}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      aria-disabled={disabled} tabIndex={disabled ? -1 : 0} className="resize-handle"
      onPointerDown={event => {
        if (disabled || drag.current || event.button !== 0 || event.ctrlKey || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, node: event.currentTarget, origin: axis === 'x' ? event.clientX : event.clientY,
          size: value, next: value, shown: value };
      }}
      onPointerMove={event => {
        const current = drag.current;
        if (!current || current.id !== event.pointerId) return;
        current.next = measure(event);
        if (current.frame !== undefined || current.next === current.shown) return;
        current.frame = requestAnimationFrame(() => {
          current.frame = undefined;
          if (drag.current !== current || current.next === current.shown) return;
          current.shown = current.next;
          onPreview(current.shown);
        });
      }}
      onPointerUp={event => {
        if (drag.current?.id !== event.pointerId) return;
        const size = measure(event);
        if (!disabled && size !== drag.current.size) onCommit(size);
        cancel();
      }}
      onLostPointerCapture={event => {
        if (drag.current?.id === event.pointerId) cancel();
      }}
      onPointerCancel={event => {
        if (drag.current?.id === event.pointerId) cancel();
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && drag.current) {
          event.preventDefault();
          event.stopPropagation();
          cancel();
          return;
        }
        if (disabled || drag.current || event.ctrlKey || event.altKey || event.metaKey) return;
        const decrease = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
        const increase = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
        const step = (event.shiftKey ? 32 : 8) * direction;
        const size = event.key === 'Home' ? min : event.key === 'End' ? max :
          event.key === decrease ? value - step : event.key === increase ? value + step : null;
        if (size === null) return;
        event.preventDefault();
        if (clamp(size) !== value) onCommit(clamp(size));
      }}
    />
  );
}
