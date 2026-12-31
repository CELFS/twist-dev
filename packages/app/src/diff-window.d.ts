import type { DiffPage } from '@twist/types';
export interface DiffNavigation { previous?: () => void; next?: () => void }
export interface DiffSearch {
  scan: (signal: AbortSignal) => AsyncIterable<{ text: string; continuation: boolean }>;
  highlight: (render?: (line: HTMLElement, row: number) => void, row?: number) => void;
}
export function showDiff(
  output: HTMLElement, signal: AbortSignal,
  load: (page: number, version: string, signal: AbortSignal, interactive?: boolean) => Promise<DiffPage>,
  position: object, fail: (error: Error) => void, wrapButton: HTMLElement,
  labels: { emptyFile: string; noDiff: string; noNewline: string },
  navigate: (actions: DiffNavigation) => void,
  ready: (search: DiffSearch) => void,
  path: string,
  copyFailed: () => void,
  selectLine?: (cursor?: import('./diff-lines').DiffCursor) => void,
): Promise<void>;
