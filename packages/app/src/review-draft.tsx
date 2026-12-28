import { createContext, useContext, useLayoutEffect, useState } from 'react';
import { Modal } from '@twist/ui';
import { useLocale } from '@twist/i18n';

export const ReviewDraft = createContext<(active: boolean) => void>(() => {});

export function useReviewDraft(dirty: boolean, pending: boolean) {
  const report = useContext(ReviewDraft);
  const [next, schedule] = useState<() => void>();
  const { t } = useLocale();
  useLayoutEffect(() => {
    report(dirty || pending);
    return () => report(false);
  }, [report, dirty, pending]);
  return {
    leave(action: () => void) {
      if (pending) return;
      if (dirty) schedule(() => action);
      else action();
    },
    prompt: next && <Modal title={t('discardDraft')} description={t('discardHint')} closeLabel={t('close')}
      onDismiss={() => schedule(undefined)}>
      <div className="review-options">
        <button className="action" onClick={() => schedule(undefined)}>{t('restartCancel')}</button>
        <button className="action" onClick={() => { schedule(undefined); next(); }}>{t('discardDraft')}</button>
      </div>
    </Modal>,
  };
}
