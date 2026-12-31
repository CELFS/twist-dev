import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readGit } from '@twist/client';
import { GitReadError } from './git-read-error';
import { useLocale } from '@twist/i18n';
import type { Change, ConflictContent, GitStatus, Project } from '@twist/types';
import { Loading, Modal } from '@twist/ui';
import type { Git } from './git-panel';
import './git-conflict.css';

export interface ConflictTarget {
  project: Project; file: Change; status: GitStatus;
  result?: string;
}

export function ConflictEditor({ target, git, update, blocked, locked }: {
  target: ConflictTarget; git: Git; update: (value?: ConflictTarget) => void; blocked: boolean; locked: boolean;
}) {
  const { t } = useLocale();
  const { project, file, status, result } = target;
  const { rebase } = status;
  const [discard, confirm] = useState(false);
  const [composing, compose] = useState(false);
  const request = { projectVersion: project.version, version: status.version, file: file.id };
  const { data, error } = useQuery({
    queryKey: ['conflict', project.id, request], retry: false, gcTime: 0, staleTime: Infinity, networkMode: 'always',
    queryFn: ({ signal }) => readGit<ConflictContent>(project.id, { action: 'viewConflict', ...request }, signal),
  });
  const stale = git.stale || !git.enabled || git.project?.id !== project.id || git.project.version !== project.version ||
    git.status?.version !== status.version;
  const pending = git.operation?.action?.action;
  const saving = pending === 'saveConflict' || pending === 'stageConflict';
  const disabled = stale || blocked || locked || git.busy || composing;
  const close = () => {
    if (!saving && !composing) result === undefined ? update() : confirm(true);
  };
  const edit = (text: string) => {
    confirm(false);
    update({ ...target, result: text === data?.text ? undefined : text });
  };
  const issue = stale && !git.stale ? 'staleGit' : blocked ? 'restoreDrafts' : undefined;
  return <Modal title={t('resolveConflict')} description={[project.name, project.path, file.path].join(' · ')}
    closeLabel={t('close')} onDismiss={close}>
    <div className="conflict-editor">
      {issue && <p className="error" role="alert">{t(issue)}</p>}
      {error && <GitReadError error={error} />}
      {!data && !error && <Loading label={t('loading')} />}
      {data && <>
        <div className="conflict-sides">
          {(['ours', 'theirs'] as const).map(side => {
            const ours = side === 'ours';
            const label = ours ? [t(rebase ? 'rebaseBase' : 'conflictCurrent'), !rebase && status.head, status.hash] :
              [t(rebase ? 'rebaseReplay' : 'conflictIncoming'), rebase?.branch, rebase?.pick?.slice(0, 7)];
            return <section key={side}>
              <strong>{label.filter(Boolean).join(' · ')}</strong>
              <pre className="custom-scrollbar" tabIndex={0}>{data[side]}</pre>
              <button className="action" disabled={disabled} onClick={() => edit(data[side])}>{t('copySide')}</button>
            </section>;
          })}
        </div>
        <label>{t('conflictResult')}
          <textarea className="custom-scrollbar" spellCheck={false} readOnly={locked || saving || stale}
            value={result ?? data.text} onCompositionStart={() => compose(true)} onCompositionEnd={() => compose(false)}
            onChange={event => {
              const value = event.target.value;
              edit(data.text.includes('\r\n') ? value.replaceAll('\n', '\r\n') : value);
            }} />
        </label>
        <p className="muted">{t('conflictWorkflow')}</p>
        <div className="flex flex-wrap justify-end gap-2">
          {discard ? <>
            <button className="action" onClick={() => confirm(false)}>{t('cancel')}</button>
            <button className="action" onClick={() => update()}>{t('discardDraft')}</button>
          </> : <>
            <button className="action" disabled={disabled || result === undefined}
              onClick={() => result !== undefined && git.run({ action: 'saveConflict', ...request, text: result }, () => update())}>
              {t('writeResult')}
            </button>
            <button className="action primary" disabled={disabled || result !== undefined}
              onClick={() => git.run({ action: 'stageConflict', ...request }, () => update())}>{t('stageResult')}</button>
          </>}
        </div>
      </>}
    </div>
  </Modal>;
}

export function RebaseControls({ git, drafts }: { git: Git; drafts: boolean }) {
  const { t } = useLocale();
  const { project, status } = git;
  const [request, setRequest] = useState<{ action: 'continueRebase' | 'abortRebase'; version: string; projectVersion: string }>();
  if (!project || !status?.rebase) return null;
  const { pick, branch } = status.rebase;
  if (!pick) return <p className="muted">{t('rebaseTerminal')}</p>;
  const dirty = status.files.some(file => (file.changes && file.xy !== '.?') || file.partial || file.blocked);
  const disabled = drafts || dirty || git.stale || git.busy || !git.enabled;
  const unresolved = status.files.some(file => file.conflict);
  const ready = request && !disabled && request.version === status.version && request.projectVersion === project.version &&
    (request.action === 'abortRebase' || !unresolved);
  const dismiss = () => setRequest(undefined);
  return <section className="flex flex-wrap gap-2 text-xs">
    <strong className="w-full break-words">{t('rebaseReplay')} · {branch} · {pick.slice(0, 7)}</strong>
    {(drafts || dirty) && <p className="error">{t(drafts ? 'branchDrafts' : 'rebaseDirty')}</p>}
    {(['continueRebase', 'abortRebase'] as const).map(action =>
      <button key={action} className="action" disabled={disabled || (action === 'continueRebase' && unresolved)}
        onClick={() => setRequest({ action, version: status.version, projectVersion: project.version })}>{t(action)}</button>)}
    {request && <Modal title={t(request.action)} description={[project.name, project.path, branch, pick.slice(0, 7)].join(' · ')}
      closeLabel={t('close')} onDismiss={dismiss}>
      <p className="text-sm">{t(!ready ? 'staleGit' : request.action === 'continueRebase' ? 'continueHint' : 'abortHint')}</p>
      <ul className="custom-scrollbar my-2 max-h-[35dvh] overflow-auto text-xs">
        {status.files.map(file => <li key={file.id}>{file.xy} · {file.path}</li>)}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        <button className="action" onClick={dismiss}>{t('cancel')}</button>
        <button className="action primary" disabled={!ready} onClick={() => {
          dismiss();
          if (ready) git.run(request);
        }}>{t(request.action)}</button>
      </div>
    </Modal>}
  </section>;
}
