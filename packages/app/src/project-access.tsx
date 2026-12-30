import { useState } from 'react';
import { FolderLock, Settings } from 'lucide-react';
import { refreshProjects } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Project } from '@twist/types';
import { IconButton } from '@twist/ui';

declare global {
  interface Window {
    twistProjectAccess?: (action: 'settings' | 'request') => Promise<'opened' | 'requested' | 'cancelled' | 'failed'>;
  }
}

export function ProjectAccess({ projects, connected }: { projects: Project[]; connected: boolean }) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const issues = projects.filter(p => p.readIssue);
  const denied = issues.some(p => p.readIssue === 'projectAccessDenied');
  const desktop = issues.some(p => p.desktopAccessDenied);
  const bridge = window.twistProjectAccess;

  async function recover(action: 'settings' | 'request') {
    if (!bridge || !connected || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await bridge(action);
      if (result === 'failed') setFailed(true);
      if (result === 'requested' || result === 'failed') refreshProjects();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="project-access w-full min-w-0">
    <div className="flex items-center gap-2">
      <FolderLock size={16} aria-hidden />
      <span className="text-sm">{t('projectAccess')}</span>
      <span className={'ml-auto text-xs ' + (issues.length ? 'error' : 'muted')}>
        {!connected ? t('disconnected') : issues.length ? t('projectReadCount', { count: issues.length }) : t('projectAccessClear')}
      </span>
    </div>
    {connected && issues.length > 0 && <>
      <ul className="custom-scrollbar mt-2 max-h-36 overflow-auto">
        {issues.map(p => <li key={p.id} className="flex flex-wrap items-center gap-x-2" title={p.path}>
          <strong className="truncate">{p.name}</strong>
          <span className="muted text-xs">{t(p.readIssue!)}</span>
        </li>)}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {desktop && bridge && <button type="button" className="action primary" disabled={busy}
          onClick={() => void recover('request')}>{t('desktopAccessRequest')}</button>}
        {denied && bridge && <IconButton label={t('projectAccessSettings')} disabled={busy}
          onClick={() => void recover('settings')}><Settings size={15} /></IconButton>}
        <button type="button" className="action" disabled={busy}
          onClick={() => { setFailed(false); refreshProjects(); }}>{t('projectAccessRecheck')}</button>
      </div>
      {failed && <p role="alert" className="error mt-1 text-xs">{t('projectAccessFailed')}</p>}
      {denied && !bridge && desktop && <p className="muted mt-1 text-xs">{t('projectAccessDesktopHint')}</p>}
    </>}
  </div>;
}
