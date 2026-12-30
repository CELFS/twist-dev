import { Suspense, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link2, Unlink } from 'lucide-react';
import { reviewTargetMatches, reviewTargets } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Project, ReviewArchive, ReviewLink, ReviewPoint, ReviewSettings, ReviewTarget } from '@twist/types';
import { IconButton, Loading, Modal, SelectMenu } from '@twist/ui';
import { request, ReviewFocus, type Catalog } from './review-archive';
import { Section } from './review-groups';
import { pageTitle } from './review-results';

type Props = {
  settings: ReviewSettings; revision: number; projects: Project[]; busy: boolean;
  choose: (sites: string[], page: string) => void;
  visit: (scope: string, page: string, target?: ReviewTarget) => void;
  available: (scope: string, target?: ReviewTarget) => boolean;
};
type Selection = Pick<ReviewLink, 'scope' | 'version'>;
type Change = { checked: boolean } | { link: ReviewLink; itemRevision: number } | { unlink: ReviewLink };
const remember = () => {};

function useArchive({ scope, version }: Selection, revision: number) {
  return useQuery<ReviewArchive[]>({
    queryKey: ['archive', [scope], version, revision], enabled: !!scope, retry: false, gcTime: 0, networkMode: 'always',
    placeholderData: (previous, query) => query?.queryKey[2] === version && (query.queryKey[1] as string[])[0] === scope ? previous : undefined,
    queryFn: ({ signal }) => Promise.all([request<ReviewArchive>({ action: 'read', scope, version }, signal)]),
  });
}

function LinkPicker({ targets, settings, revision, disabled, save }: {
  targets: Project[]; settings: ReviewSettings; revision: number; disabled: boolean; save: (change: Change) => void;
}) {
  const { t } = useLocale();
  const [project, select] = useState<number>();
  const [choice, choose] = useState<Selection>();
  const catalog = useQuery({
    queryKey: ['archives', revision, settings.revision, targets.map(p => p.id)], gcTime: 0, retry: false, networkMode: 'always',
    queryFn: ({ signal }) => request<Catalog>({ action: 'list' }, signal),
  });
  const entry = targets.find(p => p.id === project);
  const options = catalog.data?.archives.filter(({ scope }) => entry && (scope === 'project:' + entry.id ||
    settings.config.groups.some(g => scope === 'group:' + g.id && g.sites.some(s => settings.bindings[s] === (entry.parent ?? entry.id))))) ?? [];
  const selected = options.find(o => o.scope === choice?.scope && o.version === choice.version);
  const detail = useArchive(selected ?? { scope: '', version: '' }, revision);
  const rows = detail.data?.[0]?.items.filter(item => entry && selected && (item.pageInfo ?
    item.pageInfo.project === entry.id && reviewTargetMatches(settings, selected.scope, item.pageInfo, entry.parent)
    : selected.scope === 'project:' + entry.id));
  return <div className="review-section">
    <SelectMenu label={t('projects')} value={project ? String(project) : ''} onChange={value => {
      select(Number(value)); choose(undefined);
    }} options={[{ value: '', label: t('projects') }, ...targets.map(p => ({
      value: String(p.id), label: [p.name, p.branch, '#' + p.id].filter(Boolean).join(' · '),
    }))]} />
    {entry && options.length > 0 && <SelectMenu label={t('reviewVersion')} value={selected ? JSON.stringify(selected) : ''}
      onChange={value => choose(options.find(o => JSON.stringify(o) === value))}
      options={[{ value: '', label: t('reviewVersion') }, ...options.map(o => ({
        value: JSON.stringify(o), label: o.version + ' · ' + o.scope,
      }))]} />}
    {(catalog.isError || detail.isError) && <button className="action" onClick={() =>
      void (catalog.isError ? catalog.refetch() : detail.refetch())}>{t('refresh')}</button>}
    {entry && (catalog.data && !options.length || rows?.length === 0) && <p className="muted">{t('noReleaseChecks')}</p>}
    {entry && selected && rows?.map(item => <button key={item.id} className="action"
      disabled={disabled || detail.isPlaceholderData} onClick={() => save({
        link: { ...selected, project: entry.id, id: item.id }, itemRevision: item.revision,
      })}>{pageTitle(item.title, item.pageInfo)} · {item.page} · {item.id}</button>)}
  </div>;
}

function LinkedFocus({ link, props, close }: { link: ReviewLink; props: Props; close: () => void }) {
  const { t } = useLocale();
  const { scope, version, id } = link;
  const detail = useArchive(link, props.revision);
  const archive = detail.data?.[0];
  const project = props.projects.find(p => p.id === link.project);
  const item = archive?.items.find(row => row.id === id);
  const check = item && { ...item, scope };
  const [started, start] = useState(false);
  if (check && project && !started) start(true);
  if (!started) return <Modal title={t('reviewQuickRetest')} description={scope + ' · ' + version}
    closeLabel={t('close')} onDismiss={close}>
    {detail.isLoading ? <Loading compact label={t('loading')} /> : <span>{t('reviewChanged')}</span>}
  </Modal>;
  return <Suspense fallback={<Loading compact label={t('loading')} />}>
    <ReviewFocus initial={check} filter="all" remember={remember} archive={props.revision}
      runs={archive?.runs ?? []} items={check && project ? [check] : []} projects={props.projects} version={version}
      project={project} busy={props.busy} visit={props.visit} available={props.available}
      close={close} refresh={() => void detail.refetch()} />
  </Suspense>;
}

export function BatchChecks(props: Props) {
  const { t } = useLocale();
  const { settings, revision, projects, choose } = props;
  const { config, bindings } = settings;
  const [picker, pick] = useState<string>();
  const [focus, open] = useState<ReviewLink>();
  const progress = useQuery<ReviewPoint[][][]>({
    queryKey: ['progress', settings.revision, revision], enabled: !!config.versions.length, gcTime: 0, retry: false, networkMode: 'always',
    placeholderData: (previous, query) => query?.queryKey[1] === settings.revision ? previous : undefined,
    queryFn: ({ signal }) => request<ReviewPoint[][][]>({ action: 'progress', settings: settings.revision }, signal),
  });
  const save = useMutation({
    mutationFn: (data: object) => request({ action: 'point', settings: settings.revision, ...data }),
    retry: false, networkMode: 'always', onSuccess: () => pick(undefined), onSettled: () => { void progress.refetch(); },
  });
  const disabled = save.isPending || progress.isPlaceholderData || progress.isError;
  return <>
    {focus && <LinkedFocus link={focus} props={props} close={() => open(undefined)} />}
    {config.versions.length > 0 && progress.isError && <button className="action" onClick={() => void progress.refetch()}>{t('refresh')}</button>}
    {save.error && <p role="alert" className="error">{t(save.error.message)}</p>}
    {config.versions.map((version, index) => {
      const points = progress.data?.[index]?.flat();
      return <Section key={settings.revision + ':' + index} name={version.name}
        progress={points && { count: points.length, done: points.filter(point => point.checked).length }}>
        {version.checks.map((item, i) => {
          const sites = reviewTargets(config, item);
          const targets = projects.filter(p => sites.some(site => bindings[site] === (p.parent ?? p.id)));
          return <div className="review-section batch-check" key={i}>
            <strong>{item.name}</strong>
            <p className="muted">{sites.map(id => config.sites.find(s => s.id === id)?.name).join(', ')}</p>
            {item.points.map((point, j) => {
              const row = progress.data?.[index]?.[i]?.[j];
              const update = (change: Change) => row && save.mutate({ key: row.key, revision: row.revision, ...change });
              return <div key={j}>
                <div className="batch-point">
                  <label><input type="checkbox" checked={!!row?.checked} disabled={!row || disabled}
                    onChange={e => update({ checked: e.target.checked })} /><span>{point}</span></label>
                  {row && <IconButton label={t('reviewLinkCheck')} disabled={disabled || !targets.length}
                    onClick={() => pick(picker === row.key ? undefined : row.key)}><Link2 size={15} /></IconButton>}
                </div>
                {row && picker === row.key && <LinkPicker targets={targets} settings={settings} revision={revision}
                  disabled={disabled} save={update} />}
                {row?.links.map(link => {
                  const project = targets.find(p => p.id === link.project);
                  const label = [project?.name, '#' + link.project, link.version, link.scope, link.id].filter(Boolean).join(' · ');
                  return <div key={JSON.stringify(link)} className="batch-point">
                    <button className="action" title={label} disabled={!project} onClick={() => open(link)}>
                      {t('reviewQuickRetest')} · {label}
                    </button>
                    <IconButton label={t('reviewUnlinkCheck')} disabled={disabled} onClick={() => update({ unlink: link })}>
                      <Unlink size={15} />
                    </IconButton>
                  </div>;
                })}
              </div>;
            })}
            <div className="review-options">{item.pages.map(page => <button key={page} className="action"
              onClick={() => choose(sites, page)}>{config.pages.find(p => p.id === page)?.name}</button>)}</div>
          </div>;
        })}
        {version.note && <p className="muted">{version.note}</p>}
      </Section>;
    })}
  </>;
}
