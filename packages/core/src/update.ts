import type { Language } from '@twist/types';

export interface ReleaseBuild {
  version: string;
  build: number;
  arch: 'arm64' | 'x64';
  team: string;
  commit: string;
  source: string;
}

export function releaseBuild(value: unknown): value is ReleaseBuild {
  if (!value || typeof value !== 'object') return false;
  const item = value as ReleaseBuild;
  return typeof item.version === 'string' && /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(item.version) &&
    Number.isInteger(item.build) && item.build > 0 && item.build <= 9999 &&
    (item.arch === 'arm64' || item.arch === 'x64') && typeof item.team === 'string' && /^[A-Z0-9]{10}$/.test(item.team) &&
    typeof item.commit === 'string' && /^[a-f0-9]{40}$/.test(item.commit) &&
    typeof item.source === 'string' && /^[a-f0-9]{64}$/.test(item.source);
}

export const releaseTag = (item: ReleaseBuild) => 'v' + item.version + '-build.' + item.build;
export const releaseName = (item: ReleaseBuild) => 'Twist-Dev-' + item.version + '-' + item.build + '-mac-' + item.arch;
export const bundleVersion = (item: ReleaseBuild) => item.build + '.0.0';

export function newerBuild(next: ReleaseBuild, current: ReleaseBuild) {
  if (next.team !== current.team || next.arch !== current.arch || next.build <= current.build ||
      next.commit === current.commit || next.source === current.source) return false;
  const parts = current.version.split('.').map(Number);
  for (const [i, part] of next.version.split('.').entries()) {
    const diff = Number(part) - parts[i]!;
    if (diff) return diff > 0;
  }
  return true;
}

export type UpdatePhase = 'available' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'failed' | 'blocked';
export type UpdateNotes = Partial<Record<Language, { title?: string; summary?: string }>>;
export type UpdateRestriction = 'updateUnsigned' | 'updateLocation' | 'updateWindows';
export interface UpdateStatus {
  phase: UpdatePhase;
  version: string;
  build?: number;
  progress: number;
  notes?: UpdateNotes;
  restriction?: UpdateRestriction;
}
export type RestartGuard = 'busy' | 'offline' | 'drafts' | 'handoff' | 'clear';
export interface StopItem {
  id?: string;
  number?: number;
  project?: string;
  name?: string;
  service?: boolean;
  status: 'idleTerminal' | 'busyTerminal' | 'sharedTerminal' | 'pendingTerminal' | 'pendingWrite' | 'exitPending' |
    'waitingChild' | 'serviceStopping' |
    'queued' | 'starting' | 'running' | 'stopping' | 'installing';
}
export interface UpdateBridge {
  locate: (callback: (session?: string) => void) => () => void;
  guard: (language: string, state: RestartGuard) => void;
  watch: (callback: (status?: UpdateStatus) => void) => () => void;
  download: (version: string) => void;
  install: () => void;
}
