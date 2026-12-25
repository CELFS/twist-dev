export type ClientKind = 'web' | 'desktop';
export type Theme = 'system' | 'dark' | 'light';
export type Language = 'en' | 'zh';

export type Panel = 'left' | 'right' | 'bottom';
export type Layout = Record<Panel, number> & Record<`${Panel}Open`, boolean>;

export interface Preferences {
  theme: Theme;
  language: Language;
  layout: Layout;
}

export interface WorkspaceSnapshot {
  projects: Project[];
  preferences: Preferences;
  clients: Record<ClientKind, number>;
  runtime: {
    platform: string;
    arch: string;
    node: string;
    port: number;
  };
}

export type PreferenceChange = { theme: Theme } | { language: Language } | { layout: Partial<Layout> };

export type Manager = 'npm' | 'pnpm' | 'yarn';
export type ServiceState = 'off' | 'stopped' | 'starting' | 'running' | 'stopping' | 'external' | 'occupied' | 'failed' | 'missing' | 'installing';
export interface Project {
  id: number;
  parent: number | null;
  name: string;
  path: string;
  group: string;
  branch: string;
  commit: string;
  port: number | null;
  manager: Manager;
  script: string;
  scripts: string[];
  automatic: boolean;
  changed: boolean;
  needsInstall: boolean;
  installVersion: string;
  canCopyEnv: boolean;
  version: string;
  state: ServiceState;
  managed: boolean;
  pid?: number;
  memory?: number;
  url?: string;
  task?: 'installed' | 'installFailed';
}

export interface Candidate { path: string; name: string; duplicate: boolean }
export interface Selection { token: string; folders: Candidate[] }
export type ProjectAction =
  | { action: 'choose'; source: 'folder' | 'workspace' }
  | { action: 'import'; token: string; indexes: number[] }
  | { action: 'move'; id: number; target: number; after: boolean }
  | { action: 'save'; id: number; version: string; name: string; group: string; port: number | null; manager: Manager; script: string }
  | { action: 'remove' | 'start' | 'restart' | 'install' | 'syncEnv'; id: number; version: string }
  | { action: 'stop' | 'reveal' | 'open'; id: number };
