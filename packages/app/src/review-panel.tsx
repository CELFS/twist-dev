import { lazy, Suspense, useState } from 'react';
import { ChevronDown, ExternalLink, Play, Settings2, Square } from 'lucide-react';
import { useProjectAction } from '@twist/client';
import { emptyReview, previewPath, reviewTargetMatches, reviewTargets } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { PreviewAction, Project, ReviewTarget, WorkspaceSnapshot, WorkspaceView } from '@twist/types';
import { IconButton, Loading, SelectMenu } from '@twist/ui';
import { ReviewChecklist } from './review-archive';
import './review.css';

const ReviewDialog = lazy(() => import('./review-dialog').then(module => ({ default: module.ReviewDialog })));

export function useReview(state: WorkspaceSnapshot | undefined, show: () => void, current: number | undefined, preview: PreviewAction, visit: (page: string) => void) {
  const { t } = useLocale();
  const settings = state?.review ?? emptyReview;
  const { revision, config, bindings } = settings;
  const projects = state?.projects ?? [];
  const tasks = state?.previews ?? [];
  const roots = projects.filter(p => !p.parent && p.port && p.state !== 'missing');
  const mutation = useProjectAction();
  const [editing, edit] = useState(false);
  const [positions, setPositions] = useState(() => new Map<string, string>());
  const [expandedGroups] = useState(() => new Set<string>());
  const defaults = {
    revision, scope: undefined as string | undefined, release: undefined as string | undefined, language: config.defaultLanguage, page: config.defaultPage || 'home',
    custom: '', ids: [] as number[], done: [] as string[],
  };
  const [draft, setDraft] = useState(defaults);
  const choice = draft.revision === revision ? draft : defaults;
  function update(change: Partial<typeof choice>) {
    setDraft({ ...choice, ...change });
    if (!mutation.isPending) mutation.reset();
  }
  function toggle(id: number) {
    update({ ids: choice.ids.includes(id) ? choice.ids.filter(n => n !== id) : [...choice.ids, id] });
  }
  const pages = config.pages.length ? config.pages : [
    { id: 'home', name: t('reviewHome'), path: '/' }, { id: 'custom', name: t('customPage'), path: '' },
  ];
  const path = previewPath(config, choice.language, choice.page, choice.custom.trim());
  const selected = roots.filter(p => choice.ids.includes(p.id));
  const pending = (p: Project) => tasks.some(task => task.id === p.id && task.state !== 'failed');
  const stoppable = (p: Project) => (p.managed || pending(p)) && p.state !== 'installing' && p.state !== 'stopping';
  const startable = (p: Project) => !p.readIssue && !p.changed && !p.needsInstall && ['stopped', 'failed'].includes(p.state);
  const ready = (p: Project) => !pending(p) && (!!p.url || startable(p) || p.state === 'starting');
  function previewReason(p: Project) {
    if (ready(p)) return;
    if (pending(p)) return t('previewBusyProject');
    if (p.readIssue) return t(p.readIssue);
    if (p.changed) return t('changedScript');
    if (p.needsInstall) return t('needsInstall');
    return t(p.state);
  }
  const starters = selected.filter(p => startable(p) && !pending(p));
  const busy = !state || mutation.isPending;
  function run(action: 'preview' | 'startSelected', rows: Project[]) {
    if (busy || !rows.length) return;
    if (action === 'preview' && !path) return show();
    mutation.mutate({
      action: action === 'preview' ? preview : action, revision, path: action === 'preview' ? path : '',
      targets: rows.map(({ id, version }) => ({ id, version })),
    }, { onError: show });
  }
  function stop(rows: Project[]) {
    mutation.mutate({ action: 'stopSelected', ids: rows.filter(stoppable).map(p => p.id) });
  }
  function linked(sites: string[]) {
    return roots.filter(p => sites.some(id => bindings[id] === p.id));
  }
  const unlinked = config.sites.filter(site => !roots.some(p => p.id === bindings[site.id]));
  const groups = [
    ...config.groups.map(group => ({ name: group.name, rows: linked(group.sites) })),
    ...[...new Set(roots.map(p => p.group).filter(Boolean))].map(name => ({
      name, rows: roots.filter(p => p.group === name),
    })),
  ];
  function recommendations(scope: string, target?: ReviewTarget) {
    const group = config.groups.find(g => 'group:' + g.id === scope);
    if (target) {
      return projects.filter(p => p.id === target.project && p.port && ready(p) &&
        reviewTargetMatches(settings, scope, target, p.parent));
    }
    return (group ? linked(group.sites) : projects.filter(p => 'project:' + p.id === scope && p.port)).filter(ready);
  }
  function pagePath(page: string, target?: ReviewTarget) {
    const language = target?.language ?? choice.language;
    const prefix = language && language !== config.defaultLanguage ? '/' + language : '';
    return prefix + page;
  }
  function openPage(scope: string, page: string, target?: ReviewTarget) {
    if (scope === 'app') return visit(page);
    const rows = recommendations(scope, target);
    if (!rows.length || busy) return;
    mutation.mutate({ action: preview, revision, path: pagePath(page, target),
      targets: rows.map(({ id, version }) => ({ id, version })) }, { onError: show });
  }
  const error = mutation.error?.message;
  return {
    tasks, show, busy, ready, previewReason, choice,
    capture: () => ({ ...choice, positions: [...positions].map(([group, item]) => ({ group, item })) }),
    restore: ({ positions, ...view }: WorkspaceView['review']) => {
      setPositions(new Map(positions?.map(({ group, item }) => [group, item])));
      setDraft({ ...defaults, ...view });
    },
    open: (project: Project) => run('preview', [project]),
    dialog: editing && <Suspense fallback={<Loading label={t('loading')} />}>
      <ReviewDialog settings={settings} projects={projects} connected={!!state} close={() => edit(false)} />
    </Suspense>,
    panel: <div className="review-panel">
      {state && <ReviewChecklist revision={state.archiveRevision} settings={revision} current={current} projects={projects} groups={state.groups}
        choice={choice} choose={update} positions={positions} expandedGroups={expandedGroups} busy={busy} visit={openPage} pagePath={pagePath}
        available={(scope, target) => scope === 'app' || !!recommendations(scope, target).length} />}
      {error && <p className="error" role="alert">{t(error)}</p>}
      <details className="review-batch">
        <summary><ChevronDown size={14} />{t('batchReview')}</summary>
        <div className="review-section">
          <div className="flex items-center justify-between gap-2">
            <strong>{t('reviewSelection', { count: selected.length, total: roots.length })}</strong>
            <IconButton disabled={busy} label={t('reviewSettings')} onClick={() => edit(true)}><Settings2 size={16} /></IconButton>
          </div>
          <div className="review-options">
            <button className="action" disabled={!roots.length} onClick={() => update({ ids: roots.map(p => p.id) })}>{t('reviewAll')}</button>
            <button className="action" disabled={!selected.length} onClick={() => update({ ids: [] })}>{t('reviewNone')}</button>
            {groups.map(({ name, rows }, i) => <button key={i} className="action" disabled={!rows.length}
              aria-pressed={rows.length === selected.length && rows.every(p => selected.includes(p))}
              onClick={() => update({ ids: rows.map(p => p.id) })}>{name}</button>)}
          </div>
          {roots.length > 0 && <div className="review-list custom-scrollbar">
            {roots.map(p => <label key={p.id} title={p.path}>
              <input type="checkbox" checked={selected.includes(p)} onChange={() => toggle(p.id)} />
              <span className="truncate">{p.name}</span><small className="muted ml-auto">{t(p.state)}</small>
            </label>)}
          </div>}
          {!!unlinked.length && <p className="muted">{t('reviewMissing', { names: unlinked.map(site => site.name).join(', ') })}</p>}
          <div className="review-section">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{t('reviewPage')}</strong>
              {config.defaultLanguage && <SelectMenu label={t('previewLanguage')} value={choice.language}
                options={Object.entries(config.languages).map(([value, label]) => ({ value, label }))}
                onChange={language => update({ language })} />}
            </div>
            <div className="review-pages">{pages.map(page => <button className="action" key={page.id}
              aria-pressed={choice.page === page.id} onClick={() => update({ page: page.id })}>{page.name}</button>)}</div>
            {pages.find(page => page.id === choice.page)?.path === '' && <input className="review-path"
              aria-label={t('customPage')} placeholder="/" value={choice.custom} onChange={event => update({ custom: event.target.value })} />}
            {path ? <code className="muted">{path}</code> : <p className="muted">{t('invalidPreview')}</p>}
            <button className="action primary" disabled={busy || !path || !selected.some(ready)}
              onClick={() => run('preview', selected.filter(ready))}><ExternalLink size={14} />
              {t('openSelected', { count: selected.filter(ready).length })}</button>
            {selected.filter(p => !ready(p) && !pending(p)).map(p =>
              <p key={p.id} className="muted">{p.name} · {previewReason(p)}</p>)}
            <div className="review-options">
              <button className="action" disabled={busy || !starters.length}
                onClick={() => run('startSelected', starters)}><Play size={13} />{t('startSelected')}</button>
              <button className="action" disabled={busy || !selected.some(stoppable)}
                onClick={() => stop(selected)}><Square size={13} />{t('stopSelected')}</button>
              <button className="action" disabled={busy || !projects.some(stoppable)}
                onClick={() => stop(projects)}>{t('stopManaged')}</button>
            </div>
            {tasks.map(task => <p key={task.id} className={task.error ? 'error' : 'muted'} role="status">
              {projects.find(p => p.id === task.id)?.name} · {t(task.error ?? task.state)}
            </p>)}
          </div>
          {config.versions.map((version, index) => <details key={revision + ':' + index}>
            <summary><ChevronDown size={14} />{version.name}</summary>
            {version.checks.map((item, i) => {
              const sites = reviewTargets(config, item);
              const rows = linked(sites);
              return <div className="review-section" key={i}>
                <strong>{item.name}</strong>
                <p className="muted">{sites.map(id => config.sites.find(s => s.id === id)?.name).join(', ')}</p>
                {item.points.map((point, j) => {
                  const key = [index, i, j].join('-');
                  const checked = choice.done.includes(key);
                  return <label key={j}><input type="checkbox" checked={checked} onChange={() => update({
                    done: checked ? choice.done.filter(id => id !== key) : [...choice.done, key],
                  })} /><span>{point}</span></label>;
                })}
                <div className="review-options">{item.pages.map(page => <button key={page} className="action"
                  onClick={() => update({ ids: rows.map(p => p.id), page })}>
                  {pages.find(p => p.id === page)?.name}
                </button>)}</div>
              </div>;
            })}
            {version.note && <p className="muted">{version.note}</p>}
          </details>)}
        </div>
      </details>
    </div>,
  };
}

export type Review = ReturnType<typeof useReview>;
