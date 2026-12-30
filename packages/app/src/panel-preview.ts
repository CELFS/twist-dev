import { useEffect, useRef, useState } from 'react';
import type { Layout, Panel } from '@twist/types';
import { visibility } from './layout';

const travelDelay = 550;
const sideEdgeWidth = 12;
const popup = () => document.querySelector('[role="dialog"], [role="menu"]');

export function usePanelPreview(layout: Layout, disabled: boolean, previewingFile: boolean) {
  const [active, setActive] = useState<{ panel: Panel; fromProject?: boolean }>();
  const [pins, setPins] = useState({ left: false, right: false });
  const collapsed = useRef<{ panel: Panel; bounds: DOMRect }>(undefined);
  const edge = useRef<Panel>(undefined);
  const opening = useRef<number>(undefined);
  const closing = useRef<number>(undefined);
  const distance = useRef<number>(undefined);
  const floating = active && !disabled && !layout[visibility(active.panel)] &&
    !(previewingFile && active.panel === 'right') ? active.panel : undefined;

  function cancel() {
    window.clearTimeout(opening.current);
    window.clearTimeout(closing.current);
    distance.current = undefined;
  }
  function pinned(id: Panel) {
    return id !== 'bottom' && pins[id] && !disabled && !layout[visibility(id)];
  }
  function isFloating(id: Panel) {
    return !(previewingFile && id === 'right') && (floating === id || pinned(id));
  }
  function togglePin(side: 'left' | 'right') {
    if (!isFloating(side)) return;
    cancel();
    const release = pinned(side);
    setPins(current => ({ ...current, [side]: !release }));
    setActive(release ? { panel: side } : undefined);
  }
  function reset() {
    dismiss();
    setPins({ left: false, right: false });
  }
  function previewProject() {
    if (disabled || layout.leftOpen || pinned('left')) return;
    cancel();
    setActive({ panel: 'left', fromProject: true });
  }
  function dismiss() {
    cancel();
    setActive(undefined);
  }
  function editing() {
    const focus = document.activeElement;
    return focus?.closest('[data-floating]') && focus.matches('input, textarea, select, [contenteditable]');
  }
  function leave(delay: number) {
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(() => {
      if (popup() || editing()) leave(200);
      else dismiss();
    }, delay);
  }

  useEffect(() => {
    window.clearTimeout(opening.current);
    if (!floating && active) dismiss();
    if ((pins.left && !pinned('left')) || (pins.right && !pinned('right'))) {
      setPins({ left: pinned('left'), right: pinned('right') });
    }
  }, [disabled, active, floating, pins, layout.leftOpen, layout.bottomOpen, layout.rightOpen]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing || popup()) return;
      if (floating) {
        event.preventDefault();
        event.stopPropagation();
      }
      dismiss();
    }
    function travel(event: PointerEvent) {
      if (!floating || distance.current === undefined) return;
      // Keep the path from the toolbar open while the pointer approaches the panel.
      const rect = document.getElementById(floating)?.getBoundingClientRect();
      if (!rect) return;
      const next = Math.hypot(Math.max(rect.left - event.clientX, 0, event.clientX - rect.right),
        Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom));
      if (next < distance.current) {
        distance.current = next;
        leave(travelDelay);
      }
    }
    window.addEventListener('keydown', escape, { capture: true });
    window.addEventListener('pointermove', travel);
    window.addEventListener('blur', dismiss);
    return () => {
      cancel();
      window.removeEventListener('keydown', escape, { capture: true });
      window.removeEventListener('pointermove', travel);
      window.removeEventListener('blur', dismiss);
    };
  }, [floating]);

  useEffect(() => {
    if (!active?.fromProject || !floating) return;
    leave(3000);
    function outside(event: Event) {
      if (event instanceof KeyboardEvent && (event.isComposing || event.key === 'Escape')) return;
      if (event.target instanceof Element && event.target.closest('[data-floating], [role="dialog"], [role="menu"]')) return;
      dismiss();
    }
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('click', outside, true);
    window.addEventListener('wheel', outside, { capture: true, passive: true });
    window.addEventListener('keydown', outside, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('click', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('keydown', outside, true);
    };
  }, [active, floating]);

  function canPreview(panel: Panel, event: React.PointerEvent) {
    return !(previewingFile && panel === 'right') && event.pointerType !== 'touch' && !event.buttons && !disabled && !layout[visibility(panel)] && !pinned(panel);
  }
  function blockHover(panel: Panel, button: HTMLElement) {
    collapsed.current = { panel, bounds: button.getBoundingClientRect() };
    window.clearTimeout(opening.current);
  }
  function trigger(panel: Panel) {
    return {
      onPointerEnter(event: React.PointerEvent) {
        if (collapsed.current?.panel === panel || !canPreview(panel, event)) return;
        if (floating === panel) return cancel();
        window.clearTimeout(opening.current);
        opening.current = window.setTimeout(() => {
          if (!popup() && !editing()) setActive({ panel });
        }, 220);
      },
      onPointerLeave() {
        window.clearTimeout(opening.current);
        if (floating === panel) {
          distance.current = Infinity;
          leave(travelDelay);
        }
      },
    };
  }
  function edges(gap: number) {
    function leaveEdge() {
      if (edge.current) trigger(edge.current).onPointerLeave();
      edge.current = undefined;
    }
    return {
      onPointerMoveCapture(event: React.PointerEvent) {
        const { clientX, clientY, target } = event;
        // A layout update can send another enter event while the pointer is still on the toggle.
        const bounds = collapsed.current?.bounds;
        if (bounds && (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom))
          collapsed.current = undefined;
        let next: Panel | undefined;
        if (clientY >= window.innerHeight - gap) next = 'bottom';
        else if (clientX < sideEdgeWidth || clientX >= window.innerWidth - sideEdgeWidth) {
          if (target instanceof Element && target.closest('.work-area') && !target.closest('aside[data-floating]')) {
            next = clientX < sideEdgeWidth ? 'left' : 'right';
          }
        }
        if (next === edge.current) return;
        // The panel's own enter handler has already canceled dismissal when crossing into it.
        if (edge.current && target instanceof Element && target.closest('[data-floating]')) edge.current = undefined;
        else leaveEdge();
        if (next && canPreview(next, event)) {
          // Use the toolbar's travel window so the previous panel doesn't close mid-hover.
          if (floating && floating !== next) leave(travelDelay);
          edge.current = next;
          trigger(next).onPointerEnter(event);
        }
      },
      onPointerDownCapture: leaveEdge,
      onPointerLeave() { collapsed.current = undefined; leaveEdge(); },
    };
  }
  function panel(id: Panel) {
    return {
      hidden: !layout[visibility(id)] && !isFloating(id),
      'data-floating': isFloating(id) || undefined,
      onPointerEnter: floating === id ? () => {
        if (id !== 'bottom' && edge.current === id) edge.current = undefined;
        cancel();
      } : undefined,
      onPointerLeave: floating === id ? () => leave(180) : undefined,
    };
  }
  return { floating, isFloating, pinned, togglePin, reset, trigger, blockHover, edges, panel, previewProject, dismiss,
    cancelOpening: () => window.clearTimeout(opening.current) };
}
