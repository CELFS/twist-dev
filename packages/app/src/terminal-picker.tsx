import { useState } from 'react';
import { useLocale } from '@twist/i18n';
import { Modal } from '@twist/ui';
import type { ChoosePath, Target } from './terminal-paths';

export function useTerminalPicker() {
  const { t } = useLocale();
  const [dialog, show] = useState<{ targets: Target[]; path: string; finish(target?: Target): void }>();
  const choose: ChoosePath = (targets, file, signal) => new Promise(resolve => {
    function finish(target?: Target) {
      signal.removeEventListener('abort', cancel);
      show(undefined);
      resolve(target);
    }
    function cancel() { finish(); }
    signal.addEventListener('abort', cancel, { once: true });
    const point = file.point;
    show({ targets, path: file.path + (point ? ':' + point.lineNumber + ':' + point.column : ''), finish });
  });
  return {
    choose,
    picker: dialog && <Modal title={t('terminalChoosePath')} description={dialog.path}
      closeLabel={t('close')} onDismiss={() => dialog.finish()}>
      <div className="grid gap-1 min-w-0">
        {dialog.targets.map(target => <button key={target.project.id + '/' + target.path} type="button"
          disabled={target.project.gitBusy} className="action flex flex-col items-start text-left"
          onClick={() => dialog.finish(target)}>
          <strong>{target.project.name}</strong>
          <bdi className="muted">{target.project.path.replace(/[\\/]$/, '') + '/' + target.path}</bdi>
        </button>)}
      </div>
      <div className="flex justify-end mt-3">
        <button type="button" className="action" autoFocus onClick={() => dialog.finish()}>{t('cancel')}</button>
      </div>
    </Modal>,
  };
}
