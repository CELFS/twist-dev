import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { Download, RotateCw } from 'lucide-react';
import { languages, type UpdateBridge, type UpdateStatus } from '@twist/core';
import { useLocale } from '@twist/i18n';
import { IconButton, Modal, Spinner } from '@twist/ui';
import { OpenSourceCard, useIntroduction } from './open-source-card';
import { UpdateCard } from './update-card';

declare global {
  interface Window { twistUpdate?: UpdateBridge }
}

export function UpdateButton({ drafts, busy, offline, transferring, feature }: {
  drafts: boolean; busy: boolean; offline: boolean; transferring: boolean; feature?: ReactElement;
}) {
  const { t, i18n } = useLocale();
  const [status, setStatus] = useState<UpdateStatus>();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState(false);
  const entry = useRef<HTMLButtonElement>(null);
  const [intro, closeIntro] = useIntroduction();
  const mutations = useIsMutating();
  const updates = window.twistUpdate;
  const guard = busy ? 'busy' : drafts ? 'drafts' : transferring ? 'handoff' : mutations || status?.phase === 'downloading' ||
    status?.phase === 'verifying' ? 'busy' : offline ? 'offline' : 'clear';
  useLayoutEffect(() => updates?.guard(i18n.language, guard), [updates, i18n.language, guard]);
  useEffect(() => updates?.watch(setStatus), [updates]);
  useEffect(() => {
    setNotice(false);
    if (!status || (status.phase !== 'available' && status.phase !== 'ready')) return;
    if (status.phase === 'available' && !feature) return;
    const key = 'twist.update.' + status.phase;
    try {
      if (localStorage.getItem(key) === String(status.build ?? status.version)) return;
      localStorage.setItem(key, String(status.build ?? status.version));
    } catch {}
    setNotice(true);
    const timer = window.setTimeout(() => setNotice(false), 10000);
    return () => window.clearTimeout(timer);
  }, [status?.build, status?.version, status?.phase, !!feature]);
  useEffect(() => {
    if (!status) setOpen(false);
  }, [status]);
  if (!updates) return null;
  const introduction = intro && <OpenSourceCard onDismiss={closeIntro} />;
  if (!status) return introduction;
  const { phase, progress, build, version } = status;
  const ready = phase === 'ready' || phase === 'blocked';
  const installing = phase === 'installing';
  const working = phase === 'downloading' || phase === 'verifying' || installing;
  const label = build === undefined ? t(ready ? 'updateReadyVersion' : 'updateFound', { version }) :
    t(ready ? 'updateReady' : 'updateAvailable', { version, build });
  const language = languages.find(value => value === i18n.language);
  const copy = language && status.notes?.[language];
  const available = phase === 'available';
  const expanded = available && (open || notice);
  function dismiss() {
    setOpen(false);
    setNotice(false);
    entry.current?.focus({ preventScroll: true });
  }
  const blocked = drafts || busy || offline || transferring || mutations > 0;
  const message = installing ? 'updateInstalling' : phase === 'failed' ? 'updateFailed' :
    phase === 'verifying' ? 'updateVerifying' : phase === 'downloading' ? 'updateDownloading' :
    drafts ? 'updateDrafts' : blocked || phase === 'blocked' ? 'updateBlocked' : 'updateConfirm';
  return <>
    <IconButton ref={entry} className={available ? 'icon-button update-entry' : 'icon-button shrink-0'}
      label={label} aria-expanded={available ? expanded : undefined} onClick={() => {
        if (expanded) return dismiss();
        closeIntro();
        setOpen(true);
        setNotice(false);
      }}>
      {working ? <Spinner size={14} /> : ready ? <RotateCw size={14} /> : <Download size={14} />}
      {available && <span>{t('newVersion')}</span>}
    </IconButton>
    {!expanded && !open && !installing && introduction}
    {expanded && <UpdateCard label={copy ? t('updateVersion', { version }) : label}
      title={copy?.title} summary={status.restriction ? t(status.restriction) : copy?.summary} feature={feature}
      autoFocus={open} onInteract={() => setOpen(true)} onDismiss={dismiss} onUpdate={status.restriction ? undefined : () => {
        entry.current?.focus({ preventScroll: true });
        setOpen(true);
        setNotice(false);
        updates.download(version);
      }} />}
    {notice && !open && ready && <span role="status" className="accent truncate">{label}</span>}
    {!available && (open || installing) && <Modal title={label} description={t(message)} closeLabel={t('close')}
      onDismiss={() => { if (!installing) setOpen(false); }}>
      {working ? <div className="flex items-center gap-3" role="status">
        <Spinner />
        {phase === 'downloading' ? <>
          <progress className="flex-1 accent-current" aria-label={t('updateDownloading')} value={progress} max={100} />
          <span className="tabular-nums">{progress}%</span>
        </> : <span className="sr-only">{t(message)}</span>}
      </div> : <div className="flex justify-end gap-2">
        <button className="action" onClick={() => setOpen(false)}>{t('updateLater')}</button>
        {ready ? <button className="action primary" disabled={blocked} onClick={() => { setOpen(false); updates.install(); }}>{t('updateRestart')}</button> :
          <button className="action primary" onClick={() => updates.download(version)}>{t('updateRetry')}</button>}
      </div>}
    </Modal>}
  </>;
}
