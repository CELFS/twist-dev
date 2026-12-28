import type { DiffPage } from '@twist/types';
export interface DiffNavigation { previous?: () => void; next?: () => void }
export function showDiff(
  output: HTMLElement, signal: AbortSignal,
  load: (page: number, version: string, signal: AbortSignal) => Promise<DiffPage>,
  position: object, fail: (error: Error) => void, wrapButton: HTMLElement,
  labels: { emptyFile: string; noDiff: string; noNewline: string },
  navigate: (actions: DiffNavigation) => void,
): Promise<void>;
