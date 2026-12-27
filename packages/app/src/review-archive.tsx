import { useMutation, useQuery } from '@tanstack/react-query';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ReviewArchive } from '@twist/types';
import { Loading, SelectMenu } from '@twist/ui';

interface Catalog {
  scopes: { scope: string; name: string }[];
  archives: Pick<ReviewArchive, 'scope' | 'version'>[];
}
interface Props {
  revision: number; settings: number; current?: number; busy: boolean;
  choice: { scope?: string; release?: string };
  choose: (change: { scope?: string; release?: string }) => void;
  visit: (scope: string, page: string) => void;
  available: (scope: string) => boolean;
}

async function request<T>(data: object, signal?: AbortSignal): Promise<T> {
  const result = await fetch(routes.archives, {
    method: 'POST', redirect: 'error', signal: signal ?? AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1' },
    body: JSON.stringify(data),
  });
  if (!result.ok) throw new Error('reviewChanged');
  return result.json();
}

export function ReviewChecklist({ revision, settings, current, choice, choose, busy, visit, available }: Props) {
  const { t } = useLocale();
  const catalog = useQuery<Catalog>({
    queryKey: ['archives', revision, settings, current], gcTime: 0, retry: false,
    queryFn: ({ signal }) => request<Catalog>({ action: 'list' }, signal),
  });
  const archives = catalog.data?.archives ?? [];
  const scopes = [...new Set(archives.map(a => a.scope))];
  const selected = choice.scope;
  if (selected && !scopes.includes(selected) && (selected === 'project:' + current ||
    catalog.data?.scopes.some(item => item.scope === selected))) scopes.push(selected);
  const scope = choice.scope && scopes.includes(choice.scope) ? choice.scope :
    scopes.includes('project:' + current) ? 'project:' + current : 'app';
  const versions = archives.filter(a => a.scope === scope).map(a => a.version)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const version = choice.release && versions.includes(choice.release) ? choice.release : versions[0];
  const detail = useQuery<ReviewArchive>({
    placeholderData: previous => previous?.scope === scope && previous.version === version ? previous : undefined,
    queryKey: ['archive', scope, version, revision], gcTime: 0, enabled: !!version, retry: false,
    queryFn: ({ signal }) => request<ReviewArchive>({ action: 'read', scope, version }, signal),
  });
  const mark = useMutation({
    mutationFn: (data: object) => request({ ...data, action: 'mark' }), retry: false,
    onError: () => { void detail.refetch(); },
  });
  if (catalog.isError || detail.isError) return <button className="action" onClick={() => {
    void (catalog.isError ? catalog.refetch() : detail.refetch());
  }}>{t('refresh')}</button>;
  if (!catalog.data || (version && !detail.data)) return <Loading label={t('loading')} compact />;
  const { scopes: names } = catalog.data;
  const items = detail.data?.items ?? [];
  return <section className="review-section">
    <strong>{t('releaseChecks', { done: items.filter(i => i.passed).length, count: items.length })}</strong>
    <div className="review-options">
      <SelectMenu label={t('reviewScope')} value={scope} onChange={scope => choose({ scope, release: undefined })}
        options={scopes.map(value => ({ value, label: names.find(s => s.scope === value)?.name ?? value }))} />
      {version ? <SelectMenu label={t('reviewVersion')} value={version} onChange={release => choose({ scope, release })}
        options={versions.map(value => ({ value, label: value }))} /> : <span className="muted">{t('noReleaseChecks')}</span>}
    </div>
    {mark.isError && <p className="error" role="alert">{t('reviewChanged')}</p>}
    {items.map(item => {
      const text = (value: string) => item.localized ? t(value) : value;
      return <details key={JSON.stringify([scope, version, item.id])}>
        <summary>{item.passed && '✓ '}{text(item.title)}</summary>
        <div className="review-section">
          <p className="muted">{t('botNote')} · {text(item.note)}</p>
          <button className="action" disabled={busy || !available(scope)} onClick={() => visit(scope, item.page)}>
            {t('reviewPage')} · {scope === 'app' ? t(item.page) : item.page}
          </button>
          <p><strong>{t('reviewSteps')}</strong> · {text(item.steps)}</p>
          <p><strong>{t('reviewExpected')}</strong> · {text(item.expected)}</p>
          <label><input type="checkbox" checked={item.passed} disabled={mark.isPending || detail.isPlaceholderData || busy}
            onChange={() => mark.mutate({ scope, version, id: item.id, revision: item.revision, passed: !item.passed })} />
            {t('manualPass')}</label>
        </div>
      </details>;
    })}
  </section>;
}
