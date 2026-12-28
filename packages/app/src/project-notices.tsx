import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { BellDot, Check, CircleAlert, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Project } from '@twist/types';
import { IconButton } from '@twist/ui';

type Notice = { id: number; key: string; message: string; name: string; project?: number };
export type Notify = (message: string, name: string, project?: number) => void;

function Banner({ notice, dismiss }: { notice: Notice; dismiss: (id: number) => void }) {
  const { t } = useLocale();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (hover || focus) return;
    const timer = window.setTimeout(() => dismiss(notice.id), 4500);
    return () => window.clearTimeout(timer);
  }, [notice.id, hover, focus, dismiss]);
  const success = notice.message === 'copyName' || notice.message === 'fileCopied';
  const Icon = success ? Check : CircleAlert;
  const label = [t(notice.message), notice.name].filter(Boolean).join(' · ');
  return <div className="project-banner panel" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
    onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}>
    <Icon className={success ? 'accent' : 'error'} size={15} aria-hidden />
    <span title={label} role={success ? 'status' : 'alert'}>{label}</span>
    <IconButton label={t('close')} aria-label={t('close') + ' · ' + label} onClick={() => dismiss(notice.id)}>
      <X size={14} aria-hidden />
    </IconButton>
  </div>;
}

export function useProjectNotices(projects: Project[], connected: boolean) {
  const { t } = useLocale();
  const id = useId();
  const seq = useRef(0);
  const [items, setItems] = useState<Notice[]>([]);
  const notify = useCallback<Notify>((message, name, project) => {
    const key = JSON.stringify([project, message === 'copyFailed' || message === 'copyName' || message === 'fileCopied' ? 'copy' : message, name]);
    const next = { key, message, name, project, id: ++seq.current };
    setItems(old => [...old.filter(n => n.key !== key), next].slice(-3));
  }, []);
  const dismiss = useCallback((id: number) => setItems(old => old.filter(n => n.id !== id)), []);

  // Dismissing a banner never acknowledges a changed launch script.
  const pending = projects.filter(p => p.changed && p.state !== 'missing');
  const previous = useRef<Set<number>>(undefined);
  useEffect(() => {
    if (!connected) return;
    const ids = new Set(pending.map(p => p.id));
    if (previous.current) {
      for (const p of pending) if (!previous.current.has(p.id)) notify('changedScript', p.name, p.id);
      if ([...previous.current].some(key => !ids.has(key))) {
        setItems(old => old.filter(n => n.message !== 'changedScript' || ids.has(n.project!)));
      }
    }
    previous.current = ids;
  }, [connected, projects, notify]);

  return {
    notify,
    banners: <div className="project-banners">
      {items.map(item => <Banner key={item.key} notice={item} dismiss={dismiss} />)}
    </div>,
    bell: pending.length > 0 && <>
      <button type="button" className="icon-button shrink-0" popoverTarget={id} aria-controls={id}
        title={t('changedScript')} aria-label={t('changedScript') + ' · ' + pending.length}>
        <BellDot size={15} aria-hidden />
      </button>
      <section id={id} popover="auto" className="script-reminders popup panel custom-scrollbar" aria-label={t('changedScript')}>
        <strong>{t('changedScript')}</strong>
        {pending.map(p => <div key={p.id} title={p.path}>{p.name}<small className="muted">{p.path}</small></div>)}
      </section>
    </>,
  };
}
