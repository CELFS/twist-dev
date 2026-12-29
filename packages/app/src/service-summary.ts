import type { ComponentProps, RefObject } from 'react';

export function summary(panel: RefObject<HTMLElement | null>): ComponentProps<'div'> {
  return {
    className: 'service-summary',
    onPointerEnter: e => { if (e.pointerType === 'mouse') panel.current?.showPopover(); },
    onPointerLeave: e => { if (e.pointerType === 'mouse' && !e.currentTarget.matches(':focus-within')) panel.current?.hidePopover(); },
    onBlur: e => { if (!e.currentTarget.contains(e.relatedTarget)) panel.current?.hidePopover(); },
  };
}
