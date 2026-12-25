import type { ClientKind, Language, Theme } from '@twist/types';

export const loopback = '127.0.0.1';
export const servicePort = 4311;
export const webPort = 4312;
export const serviceOrigin = `http://${loopback}:${servicePort}`;
export const webOrigin = `http://${loopback}:${webPort}`;

export const themes = ['dark', 'light', 'system'] as const satisfies readonly Theme[];
export const languages = ['en', 'zh'] as const satisfies readonly Language[];
export const clients = ['web', 'desktop'] as const satisfies readonly ClientKind[];

export const routes = {
  events: '/api/events',
  preferences: '/api/preferences',
  health: '/api/health',
} as const;
