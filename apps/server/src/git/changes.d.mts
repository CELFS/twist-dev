import type { Project } from '@twist/types';

export interface Checkout { id: number; path: string; verify: () => Promise<void> }
export class ChangeError extends Error {}
export function safePath(path: string): boolean;
export function sensitive(path: string): boolean;
export function projectCounts(cwd: string, project: Pick<Project, 'branch' | 'commit'>): Promise<Pick<Project, 'changeCount' | 'tracking'>>;
export function projectChanges(project: Checkout, body: Record<string, string>, signal: AbortSignal,
  observe?: (repo: { gitDir: string; common: string }) => void): Promise<unknown>;
