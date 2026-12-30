import type { ClientKind, ClockMode, Language, Layout, Theme } from '@twist/types';
export * from './review.ts';
export * from './homepage.ts';
export * from './update.ts';
export * from './context-commands.ts';
export * from './terminal-directories.ts';
export * from './terminal-commands.ts';
export type { DesktopUsage, ProcessUsage, ToolUsage } from '@twist/types';

export const loopback = '127.0.0.1';
export const servicePort = 4311;
export const serviceStartExit = { portInUse: 2, exitedEarly: 3, timeout: 4 } as const;
export const webPort = 4312;
export const searchByteLimit = 64 * 1024 * 1024;
export const terminalScrollback = 10_000;

export function dependencyTypePath(path: string) {
  const match = /^((?:.*?\/)?node_modules)\/((?:@[\w.-]+\/)?[\w.-]+)\/(.+)$/.exec(path);
  if (!match || path.split('/').some(part => part.startsWith('.') || part.includes(':'))) return;
  const modules = match[1]!, name = match[2]!, file = match[3]!;
  if (file.split('/').includes('node_modules') || file !== 'package.json' && !/\.d\.[cm]?ts$/.test(file)) return;
  return { modules, name, file };
}
export const serviceOrigin = `http://${loopback}:${servicePort}`;
export const webOrigin = `http://${loopback}:${webPort}`;
export function panelSpacing(width: number, framed: boolean) {
  const inset = (Math.max(10, Math.min(20, Math.round(width * 0.012))) - 1) / 2;
  const innerGap = Math.floor(inset);
  // The window outline occupies one pixel of the outer inset.
  return { gap: innerGap + Number(framed), innerGap, topGap: innerGap - 3 };
}

export const themes = ['dark', 'light', 'system'] as const satisfies readonly Theme[];
export const languages = ['en', 'zh'] as const satisfies readonly Language[];
export const clockModes = ['off', 'fullscreen', 'always'] as const satisfies readonly ClockMode[];
export const clients = ['web', 'desktop'] as const satisfies readonly ClientKind[];

export function githubRepositoryName(name: string) {
  return /^[a-zA-Z0-9._-]{1,100}$/.test(name) && name !== '.' && name !== '..' && !/\.git$/i.test(name);
}

export const defaultLayout: Layout = {
  left: 244, right: 268, bottom: 208,
  leftOpen: true, rightOpen: true, bottomOpen: true,
};

export const routes = {
  console: '/api/console',
  stream: '/api/stream',
  events: '/api/events',
  preferences: '/api/preferences',
  health: '/api/health',
  switchClient: '/api/switch-client',
  projects: '/api/projects',
  notebook: '/api/notebook',
  archives: '/api/review-archives',
  git: '/api/git',
  files: '/api/files',
  search: '/api/search',
} as const;
