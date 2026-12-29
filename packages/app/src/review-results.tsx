import { useRetained } from './disclosure';
import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { ReviewArchive, ReviewPage, ReviewRun, ReviewStatus, ReviewTarget } from '@twist/types';
import { SelectMenu } from '@twist/ui';

export const statusKeys = { open: 'reviewNotStarted', processing: 'reviewProcessing', passed: 'reviewCompleted' };

export function StatusDot({ status }: { status: ReviewStatus }) {
  return <span aria-hidden className="review-dot" data-status={status} />;
}

export function ReviewState({ title, status, disabled, change, compact }: {
  compact?: boolean; title: string; status: ReviewStatus; disabled: boolean; change: (value: ReviewStatus) => void;
}) {
  const { t } = useLocale();
  const label = title + ' · ' + t(statusKeys[status]);
  return <SelectMenu label={label} disabled={disabled} value={status}
    trigger={compact ? <button type="button" className="check-state" aria-label={label}>
      <StatusDot status={status} />
    </button> : undefined}
    onChange={value => change(value as ReviewStatus)}
    options={Object.entries(statusKeys).map(([value, key]) => ({ value, label: t(key), leading: <StatusDot status={value as ReviewStatus} /> }))} />;
}

function targetName(info: ReviewTarget) {
  return ['#' + info.project, info.site, info.language].filter(Boolean).join(' · ');
}

export function pageTitle(title: string, info?: ReviewPage) {
  return info ? [title, info.risk, targetName(info)].filter(Boolean).join(' · ') : title;
}

export function ReviewInstructions({ item, pageLink }: { item: ReviewArchive['items'][number]; pageLink?: ReactNode }) {
  const { t } = useLocale();
  const info = item.pageInfo;
  const text = (value: string) => item.localized ? t(value) : value || t('reviewGap');
  return <>
    <p className="muted">{text(item.note)}</p>
    {pageLink}
    <p><strong>{t('reviewSteps')}</strong> · {text(item.steps)}</p>
    <p><strong>{t('reviewExpected')}</strong> · {text(item.expected)}</p>
    {info && <details>
      <summary><ChevronDown size={14} />{t('reviewSources')}</summary>
      <p>{targetName(info)} · {info.samples.join(' · ')}</p>
      <p className="muted">{info.sources.join('\n')}</p>
    </details>}
  </>;
}

const categories = { upload: 'reviewUpload', reference: 'reviewReference', hash: 'reviewHash',
  typecheck: 'reviewTypes', build: 'reviewBuild' };
const results = { passed: 'reviewVerified', failed: 'reviewFailed', unknown: 'reviewUnknown', skipped: 'reviewSkippedCheck' };
const missing = new Map([['requirements', 'reviewRequirements'], ['git', 'git'], ['base', 'reviewBase'],
  ['pages', 'reviewPage'], ['limit', 'reviewGapLimit']]);

export function ReviewResults({ runs, version }: { runs: ReviewRun[]; version: string }) {
  const { t } = useLocale();
  const [open, toggle] = useState(false);
  const failures = runs.reduce((total, run) => total + run.proofs.filter(row => row.result === 'failed').length, 0);
  return <details className="check-section" onToggle={event => toggle(event.currentTarget.open)}>
    <summary><ChevronDown size={14} />{t('reviewPreflight')}
      {failures > 0 && <span className="error">{t('reviewFailed')} · {failures}</span>}
    </summary>
    {useRetained(open) && <div className="check-children">
      {runs.map((run, index) => <div key={index} className="review-section">
        <p className="muted">{targetName(run)} · {version} {run.commit}</p>
        {run.gaps.length > 0 && <details>
          <summary><ChevronDown size={14} />{t('reviewGap')} · {run.gaps.length}</summary>
          {run.gaps.map(gap => <p key={gap}>{missing.has(gap) ? t(missing.get(gap)!) : gap}</p>)}
        </details>}
        {Object.entries(categories).map(([category, key]) => {
          const entries = run.proofs.filter(row => row.category === category);
          const result = entries.some(row => row.result === 'failed') ? 'failed' :
            !entries.length || entries.every(row => row.result === 'skipped') ? 'skipped' :
            entries.every(row => row.result === 'passed' && row.evidence.trim()) ? 'passed' : 'unknown';
          return <details key={category}>
            <summary><ChevronDown size={14} />{t(key)} · {t(results[result])}</summary>
            {entries.map((entry, i) => <div key={i} className="review-section">
              <p className={entry.result === 'failed' ? 'error' : 'muted'}>
                {t(results[entry.result])} · {new Date(entry.at).toLocaleString()}
              </p>
              {entry.location && <p>{entry.location}</p>}
              {entry.evidence && <code>{entry.evidence}</code>}
            </div>)}
          </details>;
        })}
      </div>)}
    </div>}
  </details>;
}
