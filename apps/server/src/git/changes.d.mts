export interface Checkout { id: number; path: string; verify: () => Promise<void> }
export class ChangeError extends Error {}
export function safePath(path: string): boolean;
export function sensitive(path: string): boolean;
export function changeCount(cwd: string): Promise<number>;
export function projectChanges(project: Checkout, body: Record<string, string>, signal: AbortSignal,
  observe?: (repo: { gitDir: string; common: string }) => void): Promise<unknown>;
