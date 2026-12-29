import type { Project, TerminalSession } from '@twist/types';

export function outputSession(p: Project, sessions: TerminalSession[]) {
  if (p.state === 'external') return;
  const install = p.state === 'installing' || !!p.task;
  return sessions.find(s => s.project === p.id && (install ? s.install : s.service)) ??
    (install ? undefined : sessions.findLast(s => s.project === p.id && s.serviceOutput));
}
