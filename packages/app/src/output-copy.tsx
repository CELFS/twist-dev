import { useEffect, useState } from 'react';
import { Check, CircleAlert, Copy } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';
import { writeClipboard } from './copy-gesture';

export function OutputCopy({ read, label = 'copyOutput' }: { read: () => string | undefined; label?: string }) {
  const { t } = useLocale();
  const [result, setResult] = useState('');
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(''), 1800);
    return () => window.clearTimeout(timer);
  }, [result]);
  const Icon = !result ? Copy : result === 'copyFailed' ? CircleAlert : Check;
  return <IconButton label={t(result || label)} onMouseDown={event => event.preventDefault()} onClick={async () => {
    const text = read();
    if (!text) return;
    try { await writeClipboard(text); setResult('reviewCopied'); }
    catch { setResult('copyFailed'); }
  }}><Icon size={15} /></IconButton>;
}
