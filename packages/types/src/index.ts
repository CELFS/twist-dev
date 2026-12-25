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
