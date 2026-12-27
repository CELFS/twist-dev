import { panelGap } from '@twist/core';
import type { Layout, Panel } from '@twist/types';

export const panelKeys = ['left', 'bottom', 'right'] as const;
export const shortcuts = { left: 'B', bottom: 'J', right: 'Alt+B' };
export const visibility = (panel: Panel) => `${panel}Open` as const;

// Keep room for the editor. Fitting a smaller window never changes the stored sizes.
export function fitLayout(layout: Layout, width: number, height: number) {
  const minCenter = 360;
  const gap = panelGap(width);
  // The window outline occupies one pixel of the outer inset.
  const visibleInset = gap - 1;
  const innerGap = Math.floor(visibleInset / 2);
  const topGap = Math.round(visibleInset / 2);
  const sideGaps = gap + innerGap;
  const sides = Number(layout.leftOpen) + Number(layout.rightOpen);
  const maxSide = Math.max(196, Math.floor((width - minCenter) / Math.max(1, sides)) - sideGaps);
  const maxBottom = Math.max(112, height - 39 - 28 - 180 - topGap - 2 * innerGap);
  const fit = (size: number, min: number, max: number) => ({
    min, max, value: Math.max(min, Math.min(size, max)),
  });
  const left = fit(layout.left, 196, maxSide);
  const available = width - (layout.leftOpen ? left.value + sideGaps : 0);
  return {
    gap,
    innerGap,
    topGap,
    left,
    centerMinWidth: Math.max(0, Math.min(minCenter - sides * sideGaps, available)),
    right: fit(layout.right, 196, maxSide),
    bottom: fit(layout.bottom, 112, maxBottom),
  };
}

export function shortcutPanel(event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.defaultPrevented ||
    event.repeat || event.isComposing) return;
  if (event.code === 'KeyB') return event.altKey ? 'right' : 'left';
  if (event.code === 'KeyJ' && !event.altKey) return 'bottom';
}
