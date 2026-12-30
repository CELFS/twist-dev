import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CloudUpload, Globe, Lock } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { githubRepositoryName, routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GitStatus, Project } from '@twist/types';
import { Loading, Modal } from '@twist/ui';
import type { Git } from './git-panel';

interface Props {
  project: Project; status: GitStatus; disabled: boolean; run: Git['run'];
}

export function GitHubPublish(props: Props) {
  const { t } = useLocale();
  const [open, show] = useState(false);
  const { status, disabled } = props;
  return <>
    <button type="button" className={status.files.length ? 'action' : 'action primary'}
      disabled={disabled || !status.hash} onClick={event => { if (event.detail <= 1) show(true); }}>
      <CloudUpload size={14} aria-hidden />{t('publishGitHub')}
    </button>
    {!status.hash && <small className="muted">{t('githubNoCommit')}</small>}
    {open && <GitHubDialog {...props} dismiss={() => show(false)} />}
  </>;
}

function GitHubDialog({ project, status, disabled, run, dismiss }: Props & { dismiss: () => void }) {
  const { t } = useLocale();
  const { id, version: projectVersion } = project;
  const version = status.history;
  const [edited, edit] = useState<string>();
  const account = useQuery({
    queryKey: ['github', id, projectVersion, version], retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: ({ signal }) => workspaceRequest<{ login: string; proof: string; name: string }>(routes.git, id,
      { action: 'viewGitHub', version, projectVersion }, signal),
  });
  const name = edited ?? account.data?.name ?? '';
  const valid = githubRepositoryName(name);
  const ready = !disabled && valid && account.isSuccess && !account.isFetching;
  return <Modal title={t('publishGitHub')} description={project.path + ' · ' + status.head + ' · ' + status.hash}
    closeLabel={t('close')} onDismiss={dismiss} onOverlayClick={dismiss}>
    {account.isPending && <Loading label={t('loading')} compact />}
    {account.error && <p role="alert" className="error">{t(account.error.message)}</p>}
    {account.data && <div className="project-form">
      <label>{t('githubRepositoryName')}
        <input autoFocus value={name} spellCheck={false} autoComplete="off" aria-invalid={!valid}
          onFocus={event => event.currentTarget.select()} onChange={event => edit(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
      </label>
      {!valid && <p role="alert" className="error">{t('githubInvalidName')}</p>}
      <p className="muted">{t('githubPublishHint', { branch: status.head })}</p>
      {(['private', 'public'] as const).map(visibility => {
        const Icon = visibility === 'private' ? Lock : Globe;
        return <button type="button" className="action w-full text-left" key={visibility} disabled={!ready}
          onClick={event => {
            if (!ready || !account.data || event.detail > 1) return;
            const { login, proof } = account.data;
            dismiss();
            run({ action: 'publishGitHub', name, login, proof, visibility, version, projectVersion });
          }}>
          <Icon size={16} aria-hidden className="shrink-0" />
          <span className="min-w-0">{t(visibility === 'private' ? 'githubPrivate' : 'githubPublic')}
            <bdi className="muted block break-all">{account.data?.login}/{name}</bdi>
          </span>
        </button>;
      })}
    </div>}
    <div className="mt-3 flex justify-end">
      <button type="button" className="action" onClick={dismiss}>{t('cancel')}</button>
    </div>
  </Modal>;
}
