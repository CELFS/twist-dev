import type { Layout, Panel } from '@twist/types';

export const panelKeys = ['left', 'bottom', 'right'] as const;
export const shortcuts = { left: 'B', bottom: 'J', right: 'Alt+B' };
export const visibility = (panel: Panel) => `${panel}Open` as const;

// Keep room for the editor. Fitting a smaller window never changes the stored sizes.
export function fitLayout(layout: Layout, width: number, height: number) {
  const stacked = width < 760;
  const sides = Number(layout.leftOpen) + Number(layout.rightOpen);
  const maxSide = Math.max(196, Math.floor((width - 360) / Math.max(1, sides)));
  const maxBottom = Math.max(112, height - 76 - 180);
  const fit = (size: number, min: number, max: number) => ({
    min, max, value: Math.max(min, Math.min(size, max)),
  });
  return {
    stacked,
    left: fit(layout.left, 196, maxSide),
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
