import { useEffect, useLayoutEffect, useState } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { Download, RotateCw } from 'lucide-react';
import type { UpdateBridge, UpdateStatus } from '@twist/core';
import { useLocale } from '@twist/i18n';
import { IconButton, Modal, Spinner } from '@twist/ui';

declare global {
  interface Window { twistUpdate?: UpdateBridge }
}

export function UpdateButton({ drafts, busy, offline, transferring, terminals }: {
  drafts: boolean; busy: boolean; offline: boolean; transferring: boolean; terminals: boolean;
}) {
  const { t, i18n } = useLocale();
  const [status, setStatus] = useState<UpdateStatus>();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState(false);
  const mutations = useIsMutating();
  const updates = window.twistUpdate;
  const guard = busy ? 'busy' : drafts ? 'drafts' : transferring ? 'handoff' : mutations || status?.phase === 'downloading' ||
    status?.phase === 'verifying' ? 'busy' : offline ? 'offline' : 'clear';
  useLayoutEffect(() => updates?.guard(i18n.language, guard), [updates, i18n.language, guard]);
  useEffect(() => updates?.watch(setStatus), [updates]);
  useEffect(() => {
    if (!status || (status.phase !== 'available' && status.phase !== 'ready')) return;
    const key = 'twist.update.' + status.phase;
    try {
      if (localStorage.getItem(key) === String(status.build)) return;
      localStorage.setItem(key, String(status.build));
    } catch {}
    setNotice(true);
    const timer = window.setTimeout(() => setNotice(false), 10000);
    return () => window.clearTimeout(timer);
  }, [status?.build, status?.phase]);
  if (!updates || !status) return null;
  const { phase, progress, build, version } = status;
  const ready = phase === 'ready' || phase === 'blocked';
  const installing = phase === 'installing';
  const working = phase === 'downloading' || phase === 'verifying' || installing;
  const label = t(ready ? 'updateReady' : 'updateAvailable', { version, build });
  const blocked = drafts || busy || offline || transferring || terminals || mutations > 0;
  const message = installing ? 'updateInstalling' : phase === 'failed' ? 'updateFailed' :
    phase === 'verifying' ? 'updateVerifying' : phase === 'downloading' ? 'updateDownloading' :
    drafts ? 'updateDrafts' : blocked || phase === 'blocked' ? 'updateBlocked' : 'updateConfirm';
  return <>
    <IconButton className="icon-button shrink-0" label={label} onClick={() => {
      setOpen(true);
      setNotice(false);
      if (phase === 'available') updates.download();
    }}>
      {working ? <Spinner size={14} /> : ready ? <RotateCw size={14} /> : <Download size={14} />}
    </IconButton>
    {notice && !open && (ready || phase === 'available') && <span role="status" className="accent truncate">{label}</span>}
    {(open || installing) && <Modal title={label} description={t(message)} closeLabel={t('close')}
      onDismiss={() => { if (!installing) setOpen(false); }}>
      {working ? <div className="flex items-center gap-3" role="status">
        <Spinner />
        {phase === 'downloading' ? <>
          <progress className="flex-1 accent-current" aria-label={t('updateDownloading')} value={progress} max={100} />
          <span className="tabular-nums">{progress}%</span>
        </> : <span className="sr-only">{t(message)}</span>}
      </div> : <div className="flex justify-end gap-2">
        <button className="action" onClick={() => setOpen(false)}>{t('updateLater')}</button>
        {ready ? <button className="action primary" disabled={blocked} onClick={() => updates.install()}>{t('updateRestart')}</button> :
          <button className="action primary" onClick={() => updates.download()}>{t('updateRetry')}</button>}
      </div>}
    </Modal>}
  </>;
}
