import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { ReviewRound } from '@twist/types';
import { Loading } from '@twist/ui';
import { request } from './review-archive';

export function ReviewRounds({ identity, revision, outcome }: {
  identity: { scope: string; version: string; id: string }; revision?: number;
  outcome: (status: ReviewRound['status']) => string;
}) {
  const { t, i18n } = useLocale();
  const [expanded, expand] = useState(false);
  const trail = useInfiniteQuery({
    queryKey: ['reviewTrail', identity, revision], initialPageParam: revision ? revision + 1 : Number.MAX_SAFE_INTEGER,
    enabled: expanded, gcTime: 0, retry: false, networkMode: 'always',
    queryFn: ({ pageParam, signal }) => request<ReviewRound[]>({ ...identity, action: 'trail', before: pageParam }, signal),
    getNextPageParam: page => page.length === 50 ? page.at(-1)?.revision : undefined,
  });
  return <details onToggle={e => expand(e.currentTarget.open)}>
    <summary><ChevronDown size={14} />{t('reviewRounds')}</summary>
    {expanded && <>
      {trail.data?.pages.flat().map(row => {
        const { event } = row;
        const text = (value: string) => event?.localized ? t(value) : value;
        return <details key={row.revision} className="review-section">
          <summary><ChevronDown size={14} />#{row.revision} · {event?.fix ? t('reviewFix') : outcome(row.status)}
            {event && ' · ' + new Date(event.at).toLocaleString(i18n.language)}</summary>
          {row.taskId && <p>{t('reviewTaskId')} · <code>{row.taskId}</code></p>}
          {event?.fix && <p>{t('reviewFix')} · <code>{event.fix}</code></p>}
          {event?.steps && <p>{t('reviewSteps')} · {text(event.steps)}</p>}
          {event?.expected && <p>{t('reviewExpected')} · {text(event.expected)}</p>}
          {row.repro && <p>{t('reviewRepro')} · {row.repro}</p>}
          {row.actual && <p>{t('reviewActual')} · {row.actual}</p>}
          {!!row.commits.length && <p>{t('reviewCommits')} · <code>{row.commits.join(' ')}</code></p>}
        </details>;
      })}
      {trail.isFetching ? <Loading compact label={t('loading')} /> : trail.isError ?
        <button className="action" onClick={() => void (trail.isFetchNextPageError ? trail.fetchNextPage() : trail.refetch())}>
          {t('refresh')}</button> : trail.hasNextPage &&
        <button className="action" onClick={() => void trail.fetchNextPage()}>{t('reviewEarlier')}</button>}
    </>}
  </details>;
}
