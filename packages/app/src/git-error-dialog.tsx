import { useLayoutEffect, useRef } from 'react';
import { useGitError } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { Project } from '@twist/types';
import { Modal } from '@twist/ui';

export function GitErrorDialog({ projects, review }: { projects: Project[]; review: (id: number) => void }) {
  const { t } = useLocale();
  const { notice, dismiss } = useGitError();
  const output = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const log = notice?.log ?? '';
  useLayoutEffect(() => {
    const node = output.current;
    if (!node) return;
    // Append to the existing text node so a selection survives new lines.
    const text = node.firstChild as Text | null;
    if (text && log.startsWith(text.data)) text.appendData(log.slice(text.length));
    else node.textContent = log;
    if (follow.current) node.scrollTop = node.scrollHeight;
  }, [log, notice?.title]);
  if (!notice) return null;
  const project = projects.find(item => item.id === notice.id);
  const blocked = project && notice.key === 'branchUnsafe';
  const { title, target, cancel, percent, cancelling, cancelled, diagnostic, key } = notice;
  const heading = cancel && title ? title : blocked ? 'switchBlocked' : !title ? 'git' :
    cancelled ? 'gitCancelled' : key ? 'gitActionFailed' : 'gitCompleted';
  const message = diagnostic ?? (key && !cancelled ? t(key) : undefined);
  function close() {
    if (cancel) return;
    follow.current = true;
    dismiss();
  }
  return <Modal title={t(heading)} description={[project?.name, target].filter(Boolean).join(' · ')}
    closeLabel={t('close')} closeDisabled={!!cancel} onDismiss={close}>
    {cancel && <progress className="mb-3 block h-1.5 w-full accent-[var(--accent)]"
      aria-label={t(heading)} max={100} value={percent} />}
    {title && (!!cancel || !!log) && <pre ref={output} tabIndex={0} className="custom-scrollbar mb-3 h-[35vh] select-text overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--surface)] p-3 font-mono text-xs"
      onScroll={event => {
        const node = event.currentTarget;
        follow.current = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
      }} />}
    {message && <pre className="custom-scrollbar mb-3 max-h-[50vh] select-text overflow-auto whitespace-pre-wrap break-words text-sm">{message}</pre>}
    {blocked && <p className="mb-3 break-all text-sm">{project.path} · {project.branch}</p>}
    <div className="flex justify-end gap-2">
      {cancel ? <button className="action" disabled={cancelling} onClick={cancel}>{t(cancelling ? 'stopping' : 'cancel')}</button> :
        <button className="action" onClick={close}>{t(blocked ? 'cancel' : 'close')}</button>}
      {blocked && <button className="action primary" onClick={() => { close(); review(project.id); }}>{t('reviewChanges')}</button>}
    </div>
  </Modal>;
}
