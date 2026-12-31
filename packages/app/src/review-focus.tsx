import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { refreshGit } from '@twist/client';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { Loading, Modal } from '@twist/ui';
import { writeClipboard } from './copy-gesture';
import type { DiffPosition, HistorySelection, Project, ReviewArchive, ReviewFeedback, ReviewRun, ReviewStatus, ReviewTarget } from '@twist/types';
import { request } from './review-archive';
import { ReviewGroups } from './review-groups';
import { pageTitle, ReviewInstructions, ReviewResults, ReviewState, StatusDot, statusKeys } from './review-results';
import { useReviewDraft } from './review-draft';
import { ReviewFile, ReviewRounds } from './review-rounds';
import { useGit } from './git-panel';
import { HistoryFiles, useCommitHistory } from './git-history';

const Notebook = lazy(() => import('./notebook').then(m => ({ default: m.Notebook })));
const Diff = lazy(() => import('./diff-view').then(m => ({ default: m.DiffView })));
type Item = ReviewArchive['items'][number] & { scope: string };
type Props = {
  initial?: Item; filter: string; remember: (key: string) => void;
  archive: number; runs: ReviewRun[]; items: Item[]; version: string; project?: Project; projects: Project[]; busy: boolean;
  visit: (scope: string, page: string, target?: ReviewTarget) => void; available: (scope: string, target?: ReviewTarget) => boolean;
  close: () => void; refresh: () => void;
};
const historyKeys = { ...statusKeys, rework: 'reviewRework', retest: 'reviewRetest' };
type Decision = Omit<ReviewFeedback, 'status'> & { status: ReviewStatus };
const key = (item: Item) => item.scope + '/' + item.id;

function reveal(button: HTMLButtonElement | null) {
  button?.scrollIntoView({ block: 'nearest' });
}

export function ReviewFocus(props: Props) {
  // A remote replacement must not silently discard an open draft or capture.
  const [selection, select] = useState(props.initial);
  const current = props.items.find(i => selection && key(i) === key(selection));
  useLayoutEffect(() => {
    if (current) { select(current); props.remember(key(current)); }
  }, [current, props.remember]);
  const item = current ?? selection;
  if (!item) return null;
  const project = item.pageInfo ? props.projects.find(p => p.id === item.pageInfo?.project) : props.project;
  return <ReviewCase key={key(item)} {...props} project={project} item={item} removed={!current} select={select} />;
}

export function reviewNeighbors(items: Item[], item: Item, filter: string) {
  const index = items.indexOf(item);
  const included = (entry: Item) => filter === 'all' || entry.status === filter;
  const after = items.slice(index + 1).filter(included);
  return { previous: items.slice(0, index).findLast(included), next: after[0],
    unfinished: after.find(entry => entry.status !== 'passed') };
}

function ReviewCase({ filter, archive, runs, items, item, removed, version, project, busy, visit, available, close, refresh, select }: Props & {
  item: Item; removed: boolean; select: (item: Item) => void;
}) {
  const { t } = useLocale();
  const text = (value: string) => item.localized ? t(value) : value;
  const title = pageTitle(text(item.title), item.pageInfo);
  const page = item.scope === 'app' ? t(item.page) : item.page;
  const [draft, edit] = useState<{ revision: number; value: Decision }>();
  const [copied, notify] = useState('');
  const [capture, showCapture] = useState(false);
  const [sources, expandSources] = useState(false);
  const feedback: Decision = draft?.value ?? {
    commits: [], repro: '', actual: '', ...item.feedback, status: item.status,
  };
  const location = feedback.location;
  const validLocation = !location || project?.id === location.project && location.path.trim() &&
    Number.isSafeInteger(location.line) && location.line > 0;
  const leaveForFile = (open: () => void) => leave(() => { close(); open(); });
  const checks = runs.filter(run => run.project === item.pageInfo?.project &&
    run.site === item.pageInfo.site && run.language === item.pageInfo.language);
  const identity = { scope: item.scope, version, id: item.id };
  const save = useMutation({
    mutationFn: () => request({ ...identity, action: 'feedback', revision: draft!.revision,
      value: { ...feedback, taskId: feedback.taskId?.trim() || undefined } }),
    onSuccess: () => { edit(undefined); refresh(); },
    onError: error => { if (error.message === 'reviewChanged') refresh(); },
    retry: false, networkMode: 'always',
  });
  const { leave, prompt } = useReviewDraft(!!draft, save.isPending);
  useLayoutEffect(() => {
    if (!removed || draft || capture || save.isPending) return;
    const first = items.find(entry => filter === 'all' || filter === entry.status);
    if (first) select(first);
    else close();
  }, [removed, draft, capture, save.isPending, items, filter, select, close]);
  function update(change: Partial<Decision>) {
    notify('');
    edit({ revision: draft?.revision ?? item.revision, value: { ...feedback, ...change } });
  }
  const { previous, next, unfinished } = reviewNeighbors(items, item, filter);
  function move(entry?: Item) {
    if (entry && entry !== item) leave(() => select(entry));
  }
  const name = project?.name ?? item.scope;
  async function copy() {
    const report = [name + ' · ' + version + ' · ' + title, page, text(item.note), t('reviewSteps') + ' · ' + text(item.steps),
      t('reviewExpected') + ' · ' + text(item.expected), t('reviewRepro') + ' · ' + feedback.repro,
      t('reviewActual') + ' · ' + feedback.actual, ...feedback.commits];
    report.push(t(statusKeys[feedback.status]));
    try { await writeClipboard(report.join('\n')); notify('reviewCopied'); }
    catch { notify('copyFailed'); }
  }
  if (capture && project) return <Suspense fallback={<Loading compact label={t('loading')} />}>
    <Notebook archive={archive} project={project} version={version} scopes={[item.scope]}
      linked={{ check: key(item), title, sources: item.mergedFrom?.map(id => item.scope + '/' + id) }}
      flow={false} daily={false} close={() => showCapture(false)} />
  </Suspense>;
  return <Modal title={t('reviewFocus')} description={name + ' · ' + version} closeLabel={t('reviewExit')} onDismiss={() => leave(close)}>
    <div className="review-focus focused-check">
      <nav className="custom-scrollbar"><ReviewGroups items={items} filter={filter === 'all' ? undefined : filter} current={items.indexOf(item)}>{(entry, index) =>
        <button key={key(entry)} type="button" aria-current={entry === item}
          ref={entry === item ? reveal : undefined} onClick={() => move(entry)}>
          <span>{index + 1}. {pageTitle(entry.localized ? t(entry.title) : entry.title, entry.pageInfo)}</span>
          <small><StatusDot status={entry.status} />{t(statusKeys[entry.status])}</small>
        </button>}</ReviewGroups></nav>
      <section className="review-panel custom-scrollbar">
        <div className="review-options">
          <button className="action" disabled={removed || !previous} onClick={() => move(previous)}>{t('previousCheck')}</button>
          <button className="action" disabled={removed || !next} onClick={() => move(next)}>{t('nextCheck')}</button>
          <button className="action" disabled={removed || !unfinished} onClick={() => move(unfinished)}>{t('nextUnfinished')}</button>
        </div>
        <div className="review-options">
          <strong>{title}</strong>
          <button className="action" disabled={removed || busy || !available(item.scope, item.pageInfo)}
            onClick={() => item.scope === 'app' ? leave(() => { close(); visit(item.scope, item.page); }) : visit(item.scope, item.page, item.pageInfo)}>
            <ExternalLink size={14} />{t('reviewPage')} · {page}
          </button>
        </div>
        <details>
          <summary><ChevronDown size={14} />{t('reviewGuide')}</summary>
          <ReviewInstructions item={item} />
          {checks.length > 0 && <ReviewResults runs={checks} version={version} />}
        </details>
        {removed && <p className="error" role="alert">{t('reviewCheckRemoved')}</p>}
        <fieldset disabled={save.isPending || removed} className="review-section">
          {item.feedback?.location && <ReviewFile location={item.feedback.location} project={project} leave={leaveForFile} />}
          <label>{t('reviewActual')}
            <textarea className="review-path custom-scrollbar" rows={3} value={feedback.actual} maxLength={4096}
              onChange={e => update({ actual: e.target.value, status: 'processing' })} />
          </label>
          <div className="review-options">
            <ReviewState title={title} status={feedback.status} disabled={save.isPending} change={status => update({ status })} />
            <button className="action primary" disabled={!validLocation || !draft || draft.revision !== item.revision}
              onClick={() => save.mutate()}>{t('save')}</button>
            {draft && <button className="action" onClick={() => leave(() => { edit(undefined); save.reset(); })}>{t('discardDraft')}</button>}
            <span role="status">{copied && t(copied)}</span>
          </div>
          {draft && draft.revision !== item.revision ? <p role="alert" className="error">{t('reviewRoundChanged')}</p> :
            save.isError && <p role="alert" className="error">{t('reviewSaveFailed')}</p>}
          <details>
            <summary><ChevronDown size={14} />{t('reviewExtras')}</summary>
            <label>{t('reviewRepro')}
              <textarea className="review-path custom-scrollbar" rows={3} value={feedback.repro} maxLength={4096}
                onChange={e => update({ repro: e.target.value, status: 'processing' })} />
            </label>
            {project && <div className="review-section">
              <label>{t('reviewFilePath')} · #{project.id}
                <input className="review-path" maxLength={4096} value={location?.path ?? ''}
                  onChange={e => update({ location: { project: project.id, path: e.target.value, line: location?.line ?? 0 } })} />
              </label>
              {location && <div className="review-options">
                <label>{t('reviewFileLine')}
                  <input className="review-path" inputMode="numeric" value={location.line || ''}
                    onChange={e => { if (/^\d*$/.test(e.target.value)) update({ location: { ...location, line: Number(e.target.value) } }); }} />
                </label>
                <button className="action" onClick={() => update({ location: undefined })}>{t('reviewRemoveLocation')}</button>
              </div>}
            </div>}
            <details>
              <summary><ChevronDown size={14} />{t('reviewTaskId')}
                {feedback.taskId && <span className="truncate muted">{feedback.taskId}</span>}</summary>
              <input className="review-path" aria-label={t('reviewTaskId')} value={feedback.taskId ?? ''} maxLength={256}
                onChange={e => update({ taskId: e.target.value })} />
              <p className="muted">{t('reviewLocalOnly')}</p>
              <code>{item.scope} · {version} · {item.id} · #{item.revision}</code>
            </details>
            {project && (project.branch || project.commit) && <CommitLinks project={project} commits={feedback.commits}
              leave={visit => leave(() => { close(); visit(); })} change={commits => update({ commits })} />}
            <div className="review-options">
              {project && <button className="action" disabled={!!draft} onClick={() => showCapture(true)}>{t('noteCapture')}</button>}
              {!removed && <button className="action" onClick={copy}>{t('reviewCopy')}</button>}
            </div>
          </details>
        </fieldset>
        {removed && draft && <button className="action" onClick={copy}>{t('reviewCopy')}</button>}
        {item.feedback && <ReviewRounds project={project} leave={leaveForFile} identity={identity} revision={item.revision} outcome={status => t(historyKeys[status])} />}
        {!!item.mergedFrom?.length && <details onToggle={event => expandSources(event.currentTarget.open)}>
          <summary><ChevronDown size={14} />{t('reviewMergedFrom')}</summary>
          {sources && item.mergedFrom.map(id => <div className="review-section" key={id}>
            <code>{id}</code>
            <ReviewRounds project={project} leave={leaveForFile} identity={{ ...identity, id }} outcome={status => t(historyKeys[status])} />
          </div>)}
        </details>}
      </section>
    </div>
    {prompt}
  </Modal>;
}

function CommitLinks({ project, commits, change, leave }: {
  project: Project; commits: string[]; change: (next: string[]) => void; leave: (visit: () => void) => void;
}) {
  const { t } = useLocale();
  const [expanded, expand] = useState(false);
  const [selected, open] = useState<HistorySelection>();
  const position = useRef<DiffPosition>({});
  const [wrapped, wrap] = useState(false);
  const git = useGit(project, expanded);
  const ready = expanded && !git.busy && !git.stale;
  const history = useCommitHistory(project.id, git.status?.history, ready, true);
  const { query } = history;
  const entries = query.data?.pages.flatMap((page, index) => page.entries.map(entry => ({ ...entry, index }))) ?? [];
  return <details onToggle={e => expand(e.currentTarget.open)}>
    <summary>{t('reviewCommits')} · {commits.length}</summary>
    {expanded && <div className="review-links custom-scrollbar">
      {git.readError && <p className="error" role="status">{t(git.readError)}</p>}
      {query.error && <p className="error" role="status">{t(query.error.message)}</p>}
      {commits.filter(hash => !entries.some(e => e.oid === hash)).map(hash => <label key={hash}>
        <input type="checkbox" checked onChange={() => change(commits.filter(c => c !== hash))} />{hash}
      </label>)}
      {entries.sort((a,b) => Number(commits.includes(b.oid)) - Number(commits.includes(a.oid))).map(entry => {
        const checked = commits.includes(entry.oid);
        const label = entry.oid.slice(0, 8);
        return <div key={entry.oid}>
          <label title={entry.message}><input type="checkbox" checked={checked} disabled={!checked && commits.length >= 40}
            onChange={() => change(checked ? commits.filter(c => c !== entry.oid) : [...commits, entry.oid])} />
            {label} · {entry.subject}</label>
          {checked && history.version && <HistoryFiles id={project.id} history={history.version} label={label} target={entry.target}
            logPage={String(entry.index)} enabled={ready} open={value => { position.current = {}; open(value); }} />}
        </div>;
      })}
      {query.isFetching && <Loading compact label={t('loading')} />}
      {query.hasNextPage && <button className="action" disabled={query.isFetching} onClick={() => void refreshGit(project.id, query.fetchNextPage())}>
        {t('loadMoreCommits')}</button>}
    </div>}
    {selected && <Modal title={selected.path} description={selected.label} closeLabel={t('close')} onDismiss={() => open(undefined)}>
      <div className="review-diff"><Suspense fallback={<Loading label={t('loading')} />}>
        <Diff id={project.id} name={project.name} history={selected} close={() => open(undefined)}
          review={{ open: value => { position.current = {}; open(value); }, leave: visit => { open(undefined); leave(visit); } }}
          position={position} wrapped={wrapped} toggle={() => wrap(!wrapped)} />
      </Suspense></div>
    </Modal>}
  </details>;
}
