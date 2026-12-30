import type { Project } from '@twist/types';

export type GitSummary = Pick<Project, 'branch' | 'commit' | 'changeCounts' | 'tracking' | 'unpublished'>;
export interface Checkout {
  git?: Project['git']; gitKey?: string;
  id: number; path: string; version: string; check?: () => void; verify: () => Promise<void>;
  guardRestore?: (paths: string[], work: (verify: () => void) => Promise<void>) => Promise<void>;
  beginRead: () => (summary: GitSummary) => Promise<void>;
}
export function clearDiffPages(): void;
export class ChangeError extends Error {}
export function safePath(path: string): boolean;
export function sensitive(path: string): boolean;
export function lastFetch(tree: { gitDir: string; key: string }): Promise<number | undefined>;
export function projectCounts(cwd: string, gitKey: string, id: number): Promise<GitSummary>;
export function projectChanges(project: Checkout, body: Record<string, string>, signal: AbortSignal,
  observe?: (repo: { gitDir: string; common: string }) => void): Promise<unknown>;
