import { panelSpacing } from '@twist/core';
import type { Layout, Panel } from '@twist/types';

export const panelKeys = ['left', 'bottom', 'right'] as const;
export const shortcuts = { left: 'B', bottom: 'J', right: 'Alt+B' };
export const panelHint = (panel: Panel, mac: boolean) =>
  mac ? '⌘' + shortcuts[panel].replace('Alt+', '⌥') : 'Ctrl+' + shortcuts[panel];
export const quickOpenHint = '⌘P';
export const visibility = (panel: Panel) => `${panel}Open` as const;

// Keep room for the editor. Fitting a smaller window never changes the stored sizes.
export function fitLayout(layout: Layout, width: number, height: number, framed = false) {
  const minCenter = 360;
  const { gap, innerGap, topGap } = panelSpacing(width, framed);
  const sideGaps = gap + innerGap;
  const sides = Number(layout.leftOpen) + Number(layout.rightOpen);
  const maxSide = Math.max(196, Math.floor((width - minCenter) / Math.max(1, sides)) - sideGaps);
  const statusHeight = 24 + gap - 4;
  const maxBottom = Math.max(112, height - (27 + gap) - statusHeight - 180 - topGap - innerGap - (innerGap - 4));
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
