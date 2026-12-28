import { lazy, memo, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Project, ProjectGroup, ReviewArchive, ReviewTarget } from '@twist/types';
import { pageTitle, ReviewInstructions, ReviewResults, ReviewState } from './review-results';
import { IconButton, Loading, SelectMenu } from '@twist/ui';

const Notebook = lazy(() => import('./notebook').then(m => ({ default: m.Notebook })));
const ReviewFocus = lazy(() => import('./review-focus').then(m => ({ default: m.ReviewFocus })));

declare const TWIST_VERSION: string;

interface Catalog {
  previewVersions?: string[];
  appProject?: number;
  scopes: { scope: string; name: string }[];
  archives: Pick<ReviewArchive, 'scope' | 'version'>[];
}
interface Props {
  projects: Project[]; groups: ProjectGroup[]; revision: number; settings: number; current?: number; busy: boolean;
  choice: { scope?: string; release?: string };
  choose: (change: { scope?: string; release?: string }) => void;
  visit: (scope: string, page: string, target?: ReviewTarget) => void;
  available: (scope: string, target?: ReviewTarget) => boolean;
}

export async function request<T>(data: object, signal?: AbortSignal): Promise<T> {
  const result = await fetch(routes.archives, {
    method: 'POST', redirect: 'error', signal: signal ?? AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'X-Twist-Dev': '1' },
    body: JSON.stringify(data),
  });
  if (!result.ok) throw new Error(result.status === 409 ? 'reviewChanged' : 'reviewSaveFailed');
  return result.json();
}

function Section({ name, title, children }: { name: string; title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className="check-section" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary title={title ?? name}><ChevronDown size={14} /><span className="truncate">{name}</span></summary>
    {open && <div className="check-children">{children}</div>}
  </details>;
}

export function ReviewChecklist(props: Props) {
  const { revision, settings, current, projects, groups } = props;
  const { t } = useLocale();
  const catalog = useQuery<Catalog>({
    queryKey: ['archives', revision, settings, projects.map(p => p.id)], gcTime: 0, retry: false, networkMode: 'always',
    placeholderData: previous => previous,
    queryFn: ({ signal }) => request<Catalog>({ action: 'list' }, signal),
  });
  if (catalog.isError && !catalog.data) return <button className="action" onClick={() => void catalog.refetch()}>{t('refresh')}</button>;
  if (!catalog.data) return <Loading label={t('loading')} compact />;
  const data = catalog.data;
  const has = (scope: string) => data.archives.some(a => a.scope === scope);
  const owns = (id: number) => has('project:' + id) || (id === data.appProject && has('app'));
  const known = new Map(projects.map(p => [p.id, p]));
  const bound = data.appProject && known.has(data.appProject);
  function checklist(id: number) {
    const project = known.get(id);
    if (!project) return <p className="muted">{t('noReleaseChecks')}</p>;
    const scopes = ['project:' + project.id];
    if (project.id === data.appProject) scopes.push('app');
    return <Archive key={id} {...props} catalog={data} scopes={scopes} />;
  }
  if (current !== undefined) return checklist(current);
  function row(id: number) {
    const p = known.get(id);
    if (!p) return null;
    const trees = projects.filter(child => child.parent === id && owns(child.id));
    if (!owns(id) && !trees.length) return <div key={id} className="check-empty muted truncate" title={p.path}>{p.name}</div>;
    return <Section key={id} name={p.name} title={p.path}>
      {owns(id) && checklist(id)}
      {trees.map(child =>
        <Section key={child.id} name={child.name} title={child.path}>{checklist(child.id)}</Section>)}
    </Section>;
  }
  const other = [...new Set(data.archives.map(a => a.scope))].filter(scope =>
    scope !== 'app' && !projects.some(p => scope === 'project:' + p.id));
  return <div>
    {groups.map(group => {
      const rows = group.ids.filter(id => known.has(id)).map(row);
      if (!group.name) return rows;
      return rows.length ? <Section key={group.name} name={group.name}>{rows}</Section> :
        <div className="check-empty muted truncate" key={group.name} title={group.name}>{group.name}</div>;
    })}
    {!bound && has('app') && <Section name={data.scopes.find(s => s.scope === 'app')!.name}>
      <Archive {...props} catalog={data} scopes={['app']} />
    </Section>}
    {other.length > 0 && <Section name={t('reviewArchives')}>
      {other.map(scope => <Section key={scope} name={data.scopes.find(s => s.scope === scope)?.name ?? scope}>
        <Archive {...props} catalog={data} scopes={[scope]} />
      </Section>)}
    </Section>}
  </div>;
}

function Archive(props: Props & { catalog: Catalog; scopes: string[] }) {
  const { t } = useLocale();
  const { catalog, scopes, choice, choose } = props;
  const versions = [...new Set(catalog.archives.filter(a => scopes.includes(a.scope)).map(a => a.version))]
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const [notes, showNotes] = useState<'daily' | 'capture' | 'flow'>();
  const [local, setLocal] = useState<string>();
  const [focused, pin] = useState<string>();
  const release = props.current === undefined ? local : choice.scope && scopes.includes(choice.scope) ? choice.release : undefined;
  const previews = scopes.includes('app') ? catalog.previewVersions ?? [] : [];
  const latest = versions[0];
  const version = focused ?? release ?? (latest && previews.includes(latest) && versions.includes(TWIST_VERSION) ? TWIST_VERSION : latest);
  const project = props.projects.find(p => scopes.includes('project:' + p.id));
  const records = project && <>
    <button className="action" onClick={() => showNotes('capture')}>{t('noteCapture')}</button>
    <button className="action" onClick={() => showNotes('daily')}>{t('daily')}</button>
    <button className="action" onClick={() => showNotes('flow')}>{t('flows')}</button>
    {notes && <Suspense fallback={<Loading compact label={t('loading')} />}>
      <Notebook flow={notes === 'flow'} daily={notes === 'daily'} project={project} version={version ?? ''} scopes={scopes} close={() => showNotes(undefined)} />
    </Suspense>}
  </>;
  if (!version || !versions.length) return <>{records}<p className="muted">{t('noReleaseChecks')}</p></>;
  const owners = scopes.filter(scope => catalog.archives.some(a => a.scope === scope && a.version === version));
  return <>{records}<Version project={project} key={JSON.stringify([scopes, version])} {...props} focus={!!focused} pin={pin} previews={previews} owners={owners} version={version} versions={owners.length ? versions : [version, ...versions]}
    select={next => {
      setLocal(next);
      choose({ scope: scopes[0], release: next });
    }} /></>;
}

function Version({ project, projects, focus, pin, revision, previews, owners, version, versions, select, busy, visit, available }: Props & {
  focus: boolean; pin: (version?: string) => void;
  project?: Project; previews: string[]; owners: string[]; version: string; versions: string[]; select: (value: string) => void;
}) {
  const { t } = useLocale();
  // Imported and built-in checks keep their original write keys, even in a shared version.
  const detail = useQuery<ReviewArchive[]>({
    placeholderData: previous => previous,
    queryKey: ['archive', owners, version, revision], gcTime: 0, retry: false, enabled: !!owners.length, networkMode: 'always',
    queryFn: ({ signal }) => Promise.all(owners.map(scope => request<ReviewArchive>({ action: 'read', scope, version }, signal))),
  });
  const mark = useMutation({
    mutationFn: (data: object) => request({ ...data, action: 'status' }), retry: false, networkMode: 'always',
    onSettled: () => { void detail.refetch(); },
  });
  const items = useMemo(() => (detail.data ?? []).flatMap(a =>
    a.items.map(item => ({ ...item, scope: a.scope }))), [detail.data]);
  // Keep idle rows stable across workspace updates, but always visit with the latest project bindings.
  const currentVisit = useRef(visit);
  useLayoutEffect(() => { currentVisit.current = visit; }, [visit]);
  const openPage = useCallback<Props['visit']>((...args) => currentVisit.current(...args), []);
  if (detail.isError && !detail.data) return <button className="action" onClick={() => void detail.refetch()}>{t('refresh')}</button>;
  if (owners.length && !detail.data) return <Loading label={t('loading')} compact />;
  const summary = detail.data?.find(a => a.summary)?.summary;
  const done = items.filter(i => i.status === 'passed').length;
  const runs = (detail.data ?? []).flatMap(a => a.runs);
  const label = (value: string) => previews.includes(value) ? t('reviewPreviewVersion', { version: value }) : value;
  return <section className="check-version">
    <div className="review-options">
      {detail.isError && <button className="action" onClick={() => void detail.refetch()}>{t('refresh')}</button>}
      {versions.length > 1 ? <SelectMenu label={t('reviewVersion')} value={version} onChange={select}
        options={versions.map(value => ({ value, label: label(value) }))} /> : <strong>{label(version)}</strong>}
      {items.length > 0 && <button className="action" onClick={() => pin(version)}>{t('reviewFocus')}</button>}
      {items.length > 0 && <span className="ml-auto muted tabular-nums" aria-label={t('releaseChecks', { done, count: items.length })}>
        {done} / {items.length}
      </span>}
    </div>
    {items.length > 0 && previews.includes(version) && <p className="muted">{t('reviewPreviewApp')}</p>}
    {!items.length && <p className="muted">{t('noReleaseChecks')}</p>}
    {items.length > 0 && summary && <Section name={t('releaseOverview')}><p className="muted">{t(summary)}</p></Section>}
    {runs.length > 0 && <ReviewResults runs={runs} version={version} />}
    {mark.isError && <p className="error" role="alert">{t('reviewChanged')}</p>}
    {focus && items.length > 0 && <Suspense fallback={<Loading compact label={t('loading')} />}>
      <ReviewFocus runs={runs} items={items} projects={projects} version={version} project={project} busy={busy} visit={visit} available={available}
        close={() => pin()} refresh={() => void detail.refetch()} />
    </Suspense>}
    {items.map((item, index) => <CheckRow key={item.scope + '/' + item.id} item={item} version={version}
      index={index} digits={String(items.length).length} mark={mark.mutate} visit={openPage}
      disabled={mark.isPending || detail.isPlaceholderData || busy} canVisit={!busy && available(item.scope, item.pageInfo)} />)}
  </section>;
}

const CheckRow = memo(function CheckRow({ item, version, index, digits, mark, visit, disabled, canVisit }: {
  item: ReviewArchive['items'][number] & { scope: string }; version: string; index: number; digits: number;
  mark: (data: object) => void; visit: Props['visit']; disabled: boolean; canVisit: boolean;
}) {
  const { t } = useLocale();
  const [open, expand] = useState(false);
  const { scope, id, revision, page, pageInfo } = item;
  const title = pageTitle(item.localized ? t(item.title) : item.title, pageInfo);
  return <div className="check-row">
    <ReviewState title={title} status={item.status} disabled={disabled}
      change={status => mark({ scope, version, id, revision, status })} />
    <details onToggle={event => expand(event.currentTarget.open)}>
      <summary title={title}>
        <span className="truncate">{title}</span>
        <span className="check-number muted tabular-nums" style={{ width: digits + 'ch' }}>{index + 1}</span>
        <ChevronDown size={14} />
      </summary>
      {open && <div className="review-section"><ReviewInstructions item={item} /></div>}
    </details>
    <IconButton label={t('reviewPage') + ' · ' + (scope === 'app' ? t(page) : page)}
      disabled={!canVisit} onClick={() => visit(scope, page, pageInfo)}>
      <ExternalLink size={14} />
    </IconButton>
  </div>;
});
