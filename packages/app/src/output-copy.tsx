import { useEffect, useState } from 'react';
import { Check, CircleAlert, Copy } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';
import { writeClipboard } from './copy-gesture';

export function OutputCopy({ read, label = 'copyOutput', insideTip }: {
  read: () => string | undefined; label?: string; insideTip?: boolean;
}) {
  const { t } = useLocale();
  const [result, setResult] = useState('');
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(''), 1800);
    return () => window.clearTimeout(timer);
  }, [result]);
  const Icon = !result ? Copy : result === 'copyFailed' ? CircleAlert : Check;
  async function copy() {
    const text = read();
    if (!text) return;
    try { await writeClipboard(text); setResult('reviewCopied'); }
    catch { setResult('copyFailed'); }
  }
  const name = t(result || label);
  const props = { onMouseDown: (event: React.MouseEvent) => event.preventDefault(), onClick: copy };
  // Opening another Radix tooltip would dismiss the one containing this button.
  if (insideTip) return <button type="button" className="icon-button" aria-label={name} title={name} {...props}>
    <Icon size={15} aria-hidden />
  </button>;
  return <IconButton label={name} {...props}><Icon size={15} /></IconButton>;
}
