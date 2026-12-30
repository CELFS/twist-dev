import { useRetained } from './disclosure';
import { lazy, memo, Suspense, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, ExternalLink } from 'lucide-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Project, ProjectGroup, ReviewArchive, ReviewTarget } from '@twist/types';
import { pageTitle, ReviewInstructions, ReviewResults, ReviewState, statusKeys } from './review-results';
import { ReviewGroups, Section } from './review-groups';
import { CommandWorkspace } from './context-menu';
import { copyGesture } from './copy-gesture';
import { OutputCopy } from './output-copy';
import { IconButton, Loading, SelectMenu } from '@twist/ui';

const ReviewFocus = lazy(() => import('./review-focus').then(m => ({ default: m.ReviewFocus })));

declare const TWIST_VERSION: string;

export interface Catalog {
  previewVersions?: string[];
  appProject?: number;
  scopes: { scope: string; name: string }[];
  archives: Pick<ReviewArchive, 'scope' | 'version'>[];
}
interface Props {
  projects: Project[]; groups: ProjectGroup[]; revision: number; settings: number; current?: number; busy: boolean;
  choice: { scope?: string; release?: string };
  expandedGroups: Set<string>;
  positions: Map<string, string>;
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
  const [local, setLocal] = useState<string>();
  const [focused, pin] = useState<string>();
  const release = props.current === undefined ? local : choice.scope && scopes.includes(choice.scope) ? choice.release : undefined;
  const previews = scopes.includes('app') ? catalog.previewVersions ?? [] : [];
  const latest = versions[0];
  const version = focused ?? release ?? (latest && previews.includes(latest) && versions.includes(TWIST_VERSION) ? TWIST_VERSION : latest);
  const project = props.projects.find(p => scopes.includes('project:' + p.id));
  if (!version || !versions.length) return <p className="muted">{t('noReleaseChecks')}</p>;
  const owners = scopes.filter(scope => catalog.archives.some(a => a.scope === scope && a.version === version));
  const name = project?.name ?? catalog.scopes.find(s => s.scope === owners[0])?.name;
  return <Version name={name} project={project} key={JSON.stringify([scopes, version])} {...props} focus={!!focused} pin={pin} previews={previews} owners={owners} version={version} versions={owners.length ? versions : [version, ...versions]}
    select={next => {
      setLocal(next);
      choose({ scope: scopes[0], release: next });
    }} />;
}

type Check = ReviewArchive['items'][number] & { scope: string };
type Translate = ReturnType<typeof useLocale>['t'];

function checkContent(item: Check, t: Translate) {
  const text = (value: string) => item.localized ? t(value) : value;
  const title = pageTitle(text(item.title), item.pageInfo);
  const path = item.scope === 'app' ? t(item.page) : item.page;
  const read = () => [title, text(item.note), path,
    t('reviewSteps') + ' · ' + text(item.steps), t('reviewExpected') + ' · ' + text(item.expected)].join('\n');
  return { title, path, read };
}

function versionText(heading: string, items: Check[], t: Translate) {
  const blocks = [heading];
  items.forEach((item, index) => {
    const previous = items[index - 1];
    const group = item.groupPath;
    if (group?.length && (previous?.scope !== item.scope || previous.groupPath?.length !== group.length ||
      group.some((part, depth) => part !== previous.groupPath?.[depth]))) {
      blocks.push(group.join(' / '));
    }
    blocks.push((index + 1) + '. ' + checkContent(item, t).read());
  });
  return blocks.join('\n\n');
}

function Version({ name, project, projects, focus, pin, revision, previews, owners, version, versions, select, busy, visit, available, expandedGroups, positions }: Props & {
  focus: boolean; pin: (version?: string) => void;
  name?: string; project?: Project; previews: string[]; owners: string[]; version: string; versions: string[]; select: (value: string) => void;
}) {
  const { t } = useLocale();
  const { notify } = useContext(CommandWorkspace)!;
  const [filter, filterBy] = useState('all');
  const position = JSON.stringify([project?.id, owners, version]);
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
  const remember = useCallback((key: string) => positions.set(position, key), [positions, position]);
  // Keep idle rows stable across workspace updates, but always visit with the latest project bindings.
  const currentVisit = useRef(visit);
  useLayoutEffect(() => { currentVisit.current = visit; }, [visit]);
  const openPage = useCallback<Props['visit']>((...args) => currentVisit.current(...args), []);
  if (detail.isError && !detail.data) return <button className="action" onClick={() => void detail.refetch()}>{t('refresh')}</button>;
  if (owners.length && !detail.data) return <Loading label={t('loading')} compact />;
  const summary = detail.data?.find(a => a.summary)?.summary;
  const visible = items.filter(item => filter === 'all' || filter === item.status);
  const done = items.filter(i => i.status === 'passed').length;
  const runs = (detail.data ?? []).flatMap(a => a.runs);
  const label = (value: string) => previews.includes(value) ? t('reviewPreviewVersion', { version: value }) : value;
  return <section className="check-version">
    <div className="review-options">
      {detail.isError && <button className="action" onClick={() => void detail.refetch()}>{t('refresh')}</button>}
      <div className="check-version-name">
        {versions.length > 1 ? <SelectMenu label={t('reviewVersion')} value={version} onChange={select}
          options={versions.map(value => ({ value, label: label(value) }))} /> : <strong>{label(version)}</strong>}
        {items.length > 0 && <IconButton label={t('copyReviewVersion')} onClick={async () => {
          const text = versionText([name, label(version)].filter(Boolean).join(' · '), items, t);
          try {
            if (!copyGesture(text)) await navigator.clipboard.writeText(text);
            notify('fileCopied', '', project?.id);
          } catch { notify('copyFailed', '', project?.id); }
        }}><Copy size={15} aria-hidden /></IconButton>}
      </div>
      {items.length > 0 && <SelectMenu label={t('checkFilter')} value={filter} onChange={filterBy}
        options={[{ value: 'all', label: t('allChecks') + ' · ' + items.length },
          ...Object.entries(statusKeys).map(([value, key]) => ({
            value, label: t(key) + ' · ' + items.filter(item => item.status === value).length,
          }))]} />}
      {items.length > 0 && <button className="action" disabled={!visible.length} onClick={() => pin(version)}>{t('reviewFocus')}</button>}
      {items.length > 0 && <span className="ml-auto muted tabular-nums" aria-label={t('releaseChecks', { done, count: items.length })}>
        {done} / {items.length}
      </span>}
    </div>
    {items.length > 0 && previews.includes(version) && <p className="muted">{t('reviewPreviewApp')}</p>}
    {!items.length && <p className="muted">{t('noReleaseChecks')}</p>}
    {items.length > 0 && summary && <Section name={t('releaseOverview')}><p className="muted">{t(summary)}</p></Section>}
    {runs.length > 0 && <ReviewResults runs={runs} version={version} />}
    {mark.isError && <p className="error" role="alert">{t('reviewChanged')}</p>}
    {focus && <Suspense fallback={<Loading compact label={t('loading')} />}>
      <ReviewFocus initial={visible.find(entry => entry.scope + '/' + entry.id === positions.get(position)) ?? visible[0]}
        remember={remember} filter={filter} archive={revision} runs={runs} items={items} projects={projects} version={version} project={project} busy={busy} visit={visit} available={available}
        close={() => pin()} refresh={() => void detail.refetch()} />
    </Suspense>}
    {!!items.length && !visible.length && <p className="muted">{t('noMatchingChecks')}</p>}
    <ReviewGroups items={items} filter={filter === 'all' ? undefined : filter} memory={{ project: project?.id, version, expanded: expandedGroups }}>{(item, index) => <CheckRow key={item.scope + '/' + item.id} item={item} version={version}
      remember={remember}
      index={index} digits={String(items.length).length} mark={mark.mutate} visit={openPage}
      disabled={mark.isPending || detail.isPlaceholderData || busy} canVisit={!busy && available(item.scope, item.pageInfo)} />}</ReviewGroups>
  </section>;
}

const CheckRow = memo(function CheckRow({ item, version, index, digits, mark, visit, disabled, canVisit, remember }: {
  remember: (key: string) => void;
  item: Check; version: string; index: number; digits: number;
  mark: (data: object) => void; visit: Props['visit']; disabled: boolean; canVisit: boolean;
}) {
  const { t } = useLocale();
  const [open, expand] = useState(false);
  const { scope, id, revision, page, pageInfo } = item;
  const { title, path, read } = checkContent(item, t);
  const pageLabel = t('reviewPage') + ' · ' + path;
  const openPage = () => { remember(scope + '/' + id); visit(scope, page, pageInfo); };
  return <div className="check-row">
    <ReviewState compact title={title} status={item.status} disabled={disabled}
      change={status => mark({ scope, version, id, revision, status })} />
    <details onToggle={event => {
      expand(event.currentTarget.open);
      if (event.currentTarget.open) remember(scope + '/' + id);
    }}>
      <summary title={title}>
        <span className="truncate">{title}</span>
        <span className="check-number muted tabular-nums" style={{ width: digits + 'ch' }}>{index + 1}</span>
        <ChevronDown size={14} />
      </summary>
      {useRetained(open) && <div className="review-section">
        <div className="check-title">
          <span className="muted break-all">{pageLabel}</span>
          <OutputCopy label="copyReviewCheck" read={read} />
        </div>
        <ReviewInstructions item={item} />
      </div>}
    </details>
    <IconButton label={pageLabel} disabled={!canVisit} onClick={openPage}>
      <ExternalLink size={14} />
    </IconButton>
  </div>;
});
