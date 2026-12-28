import { lazy, Suspense, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { Loading, Modal, SelectMenu } from '@twist/ui';
import type { DiffPosition, HistorySelection, Project, ReviewArchive, ReviewFeedback } from '@twist/types';
import { request } from './review-archive';
import { useReviewDraft } from './review-draft';
import { useGit } from './git-panel';
import { HistoryFiles, useCommitHistory } from './git-history';

const Diff = lazy(() => import('./diff-view').then(m => ({ default: m.DiffView })));
type Item = ReviewArchive['items'][number] & { scope: string };
type Props = {
  items: Item[]; version: string; project?: Project; busy: boolean;
  visit: (scope: string, page: string) => void; available: (scope: string) => boolean;
  close: () => void; refresh: () => void;
};
const statusKeys = { open: 'reviewPending', rework: 'reviewRework', retest: 'reviewRetest', passed: 'reviewPassed' };
const key = (item: Item) => item.scope + '/' + item.id;

export function ReviewFocus(props: Props) {
  const [selection, select] = useState(key(props.items[0]!));
  const item = props.items.find(i => key(i) === selection) ?? props.items[0]!;
  return <ReviewCase key={key(item)} {...props} item={item} select={select} />;
}

function ReviewCase({ items, item, version, project, busy, visit, available, close, refresh, select }: Props & {
  item: Item; select: (key: string) => void;
}) {
  const { t } = useLocale();
  const text = (value: string) => item.localized ? t(value) : value;
  const title = text(item.title);
  const page = item.scope === 'app' ? t(item.page) : item.page;
  const [draft, edit] = useState<{ revision: number; value: ReviewFeedback }>();
  const [copied, notify] = useState('');
  const [showTrail, toggle] = useState(false);
  const feedback: ReviewFeedback = draft?.value ?? item.feedback ?? {
    commits: [], repro: '', actual: '', status: item.passed ? 'passed' : 'open',
  };
  const identity = { scope: item.scope, version, id: item.id };
  const trail = useQuery({ queryKey: ['reviewTrail', identity, item.revision], enabled: showTrail, gcTime: 0,
    queryFn: ({ signal }) => request<ReviewFeedback[]>({ ...identity, action: 'trail' }, signal) });
  const save = useMutation({
    mutationFn: () => request({ ...identity, action: 'feedback', ...draft }),
    onSuccess: () => { edit(undefined); refresh(); },
    onError: refresh, retry: false,
  });
  const { leave, prompt } = useReviewDraft(!!draft, save.isPending);
  function update(change: Partial<ReviewFeedback>) {
    notify('');
    edit({ revision: draft?.revision ?? item.revision, value: { ...feedback, ...change } });
  }
  const name = project?.name ?? item.scope;
  const outcome = (status: ReviewFeedback['status']) => t(status === 'passed' && !feedback.actual && !feedback.repro
    ? 'manualPass' : statusKeys[status]);
  async function copy() {
    const report = [name + ' · ' + version + ' · ' + title, page, text(item.note), t('reviewSteps') + ' · ' + text(item.steps),
      t('reviewExpected') + ' · ' + text(item.expected), t('reviewRepro') + ' · ' + feedback.repro,
      t('reviewActual') + ' · ' + feedback.actual, ...feedback.commits];
    if (feedback.status !== 'open') report.push(outcome(feedback.status));
    try { await navigator.clipboard.writeText(report.join('\n')); notify('reviewCopied'); }
    catch { notify('copyFailed'); }
  }
  const incomplete = feedback.status === 'rework' && (!feedback.repro.trim() || !feedback.actual.trim());
  return <Modal title={t('reviewFocus')} description={name + ' · ' + version} closeLabel={t('reviewExit')} onDismiss={() => leave(close)}>
    <div className="review-focus">
      <nav className="custom-scrollbar">{items.map((entry, index) =>
        <button key={key(entry)} type="button" aria-current={entry === item}
          onClick={() => { if (entry !== item) leave(() => select(key(entry))); }}>
          {index + 1}. {entry.localized ? t(entry.title) : entry.title}
          {entry.passed ? ' ✓' : entry.feedback && entry.feedback.status !== 'open' && ' · ' + t(statusKeys[entry.feedback.status])}
        </button>)}</nav>
      <section className="review-panel custom-scrollbar">
        <strong>{title}</strong>
        <p className="muted">{text(item.note)}</p>
        <button className="action" disabled={busy || !available(item.scope)}
          onClick={() => item.scope === 'app' ? leave(() => { close(); visit(item.scope, item.page); }) : visit(item.scope, item.page)}>
          <ExternalLink size={14} />{t('reviewPage')} · {page}
        </button>
        <p><strong>{t('reviewSteps')}</strong> · {text(item.steps)}</p>
        <p><strong>{t('reviewExpected')}</strong> · {text(item.expected)}</p>
        <fieldset disabled={save.isPending} className="review-section">
          {project && (project.branch || project.commit) && <CommitLinks project={project} commits={feedback.commits}
            change={commits => update({ commits })} />}
          {(['repro', 'actual'] as const).map(field =>
            <label key={field}>{t(field === 'repro' ? 'reviewRepro' : 'reviewActual')}
              <textarea className="review-path custom-scrollbar" rows={3} value={feedback[field]} maxLength={4096}
                required={feedback.status === 'rework'} onChange={e => update({ [field]: e.target.value })} />
            </label>)}
          <div className="review-options">
            <SelectMenu label={t('review')} value={feedback.status} onChange={status => update({ status: status as ReviewFeedback['status'] })}
              options={Object.keys(statusKeys).map(value => ({ value, label: outcome(value as ReviewFeedback['status']) }))} />
            <button className="action primary" disabled={!draft || incomplete || draft.revision !== item.revision}
              onClick={() => save.mutate()}>{t('save')}</button>
            {draft && <button className="action" onClick={() => leave(() => { edit(undefined); save.reset(); })}>{t('discardDraft')}</button>}
            <button className="action" onClick={copy}>{t('reviewCopy')}</button>
            <span role="status">{copied && t(copied)}</span>
          </div>
          {(save.isError || draft && draft.revision !== item.revision) && <p role="alert" className="error">{t('reviewChanged')}</p>}
        </fieldset>
        {item.feedback && <details onToggle={e => toggle(e.currentTarget.open)}>
          <summary>{t('reviewActual')}</summary>
          {trail.isError && <p role="alert">{t('reviewChanged')}</p>}
          {trail.data?.map((row, index) => <div className="review-section" key={index}>
            <strong>{t(statusKeys[row.status])}</strong><p>{row.repro}</p><p>{row.actual}</p><code>{row.commits.join(' ')}</code>
          </div>)}
        </details>}
      </section>
    </div>
    {prompt}
  </Modal>;
}

function CommitLinks({ project, commits, change }: { project: Project; commits: string[]; change: (next: string[]) => void }) {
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
      {(query.error || git.stale) && <p className="error">{t('staleGit')}</p>}
      {query.hasNextPage && <button className="action" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
        {t('loadMoreCommits')}</button>}
    </div>}
    {selected && <Modal title={selected.path} description={selected.label} closeLabel={t('close')} onDismiss={() => open(undefined)}>
      <div className="review-diff"><Suspense fallback={<Loading label={t('loading')} />}>
        <Diff id={project.id} name={project.name} history={selected} close={() => open(undefined)}
          position={position} wrapped={wrapped} toggle={() => wrap(!wrapped)} blocked openSource={() => {}} />
      </Suspense></div>
    </Modal>}
  </details>;
}
