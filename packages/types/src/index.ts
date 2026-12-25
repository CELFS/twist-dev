export type ClientKind = 'web' | 'desktop';
export type Theme = 'system' | 'dark' | 'light';
export type Language = 'en' | 'zh';

export interface Preferences {
  theme: Theme;
  language: Language;
}

export interface WorkspaceSnapshot {
  preferences: Preferences;
  clients: Record<ClientKind, number>;
  runtime: {
    platform: string;
    arch: string;
    node: string;
    port: number;
  };
}

export type PreferenceChange = { theme: Theme } | { language: Language };
