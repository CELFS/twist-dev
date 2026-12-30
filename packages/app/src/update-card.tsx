import type { ReactElement } from 'react';
import { ArrowRight, ArrowUpRight, Sparkles, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';
import './update-card.css';

type UpdateCardProps = {
  label: string; title?: string; summary?: string; feature?: ReactElement;
  onDismiss: () => void; onInteract?: () => void; autoFocus?: boolean;
} & ({ introduction: true; onUpdate?: never } | { introduction?: false; onUpdate?: () => void });

export function UpdateCard({ label, title, summary, feature, introduction, onDismiss, onUpdate, onInteract, autoFocus }: UpdateCardProps) {
  const { t } = useLocale();
  const close = t(introduction ? 'close' : 'collapseUpdate');
  return <section className="update-card panel" aria-label={label} data-floating="" data-feature={!!feature}
    onFocus={onInteract} onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); onDismiss(); }
    }}>
    <IconButton className="icon-button update-close" label={close} onClick={onDismiss} autoFocus={autoFocus}>
      <X size={14} aria-hidden />
    </IconButton>
    <div className="update-content custom-scrollbar">
      {feature ?? <div className="update-brand"><img src="/twist-dev.svg" width="38" height="38" alt="" /></div>}
      <div className="update-copy">
        <div className="accent flex items-center gap-1 font-semibold">
          <Sparkles className="shrink-0" size={15} aria-hidden />{label}
        </div>
        {title && <h2>{title}</h2>}
        {summary && <p className="muted">{summary}</p>}
        <div className="update-actions flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="action" onClick={onDismiss}>{t(introduction ? 'close' : 'updateLater')}</button>
          {introduction && <a className="action primary" href="https://github.com/CELFS/twist-dev" target="_blank"
            rel="noopener noreferrer" onClick={onDismiss}>{t('viewRepository')}<ArrowUpRight size={15} aria-hidden /></a>}
          {onUpdate && <button type="button" className="action primary" onClick={onUpdate}>
            {t('updateNow')}<ArrowRight size={15} aria-hidden />
          </button>}
        </div>
      </div>
    </div>
  </section>;
}
