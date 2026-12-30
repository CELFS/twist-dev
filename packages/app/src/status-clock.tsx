import { memo, useEffect, useState, useSyncExternalStore } from 'react';
import { useLocale } from '@twist/i18n';
import type { ClockMode } from '@twist/types';
import { InlineTip } from './inline-tip';

const fullscreenMode = window.matchMedia('(display-mode: fullscreen)');

function fullscreen() {
  return document.documentElement.hasAttribute('data-native-fullscreen') ||
    !!document.fullscreenElement || fullscreenMode.matches;
}

function watchFullscreen(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributeFilter: ['data-native-fullscreen'] });
  document.addEventListener('fullscreenchange', notify);
  fullscreenMode.addEventListener('change', notify);
  return () => {
    observer.disconnect();
    document.removeEventListener('fullscreenchange', notify);
    fullscreenMode.removeEventListener('change', notify);
  };
}

function LocalTime() {
  const { i18n } = useLocale();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: number;
    function tick() {
      const time = Date.now();
      setNow(time);
      timer = window.setTimeout(tick, 60000 - time % 60000);
    }
    tick();
    return () => window.clearTimeout(timer);
  }, []);

  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(now);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'full' }).format(now);
  return <InlineTip label={date}>
    <time className="status-clock muted shrink-0 tabular-nums">{time}</time>
  </InlineTip>;
}

function FullscreenClock() {
  return useSyncExternalStore(watchFullscreen, fullscreen) ? <LocalTime /> : null;
}

export const StatusClock = memo(function StatusClock({ mode }: { mode: ClockMode }) {
  if (mode === 'fullscreen') return <FullscreenClock />;
  return mode === 'always' ? <LocalTime /> : null;
});
