import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';

export function HtmlPreview({ id, path, disabled }: { id: number; path: string; disabled?: boolean }) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!/\.html?$/i.test(path)) return null;
  return <IconButton label={error ? t(error) : t('htmlBrowser')} disabled={disabled} loading={busy}
    onClick={async () => {
      setBusy(true);
      setError('');
      try { await workspaceRequest(routes.files, id, { action: 'previewHtml', path }); }
      catch (err) { setError((err as Error).message); }
      finally { setBusy(false); }
    }}><ExternalLink size={14} className={error ? 'error' : undefined} /></IconButton>;
}
