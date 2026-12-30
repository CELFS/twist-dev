import { useState } from 'react';
import { useLocale } from '@twist/i18n';
import { Modal } from '@twist/ui';
import type { LintStatus } from './editor-lint';

export function LintIndicator({ status }: { status: LintStatus }) {
  const { t } = useLocale();
  const [confirm, setConfirm] = useState(false);
  const label = t(status.state);
  if (!status.allow) return <span className="muted truncate" title={label}>{label}</span>;
  return <>
    <button className="status-action shrink-0" title={label} onClick={() => setConfirm(true)}>{label}</button>
    {confirm && <Modal title={t('lintConfirm')} description={t('lintConsent')} closeLabel={t('close')} onDismiss={() => setConfirm(false)}>
      <p className="mb-3 break-all text-sm">{status.path}</p>
      <div className="flex justify-end gap-2">
        <button className="action" autoFocus onClick={() => setConfirm(false)}>{t('cancel')}</button>
        <button className="action primary" onClick={() => { setConfirm(false); status.allow?.(); }}>{t('lintAllow')}</button>
      </div>
    </Modal>}
  </>;
}
