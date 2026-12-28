import { useEffect, useState } from 'react';
import { Clipboard, Copy, FilePlus2, FolderInput, FolderSearch, Link, Pencil, TextCursorInput } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { FileMutation, Project } from '@twist/types';
import { ActionMenu, IconButton, Modal, Spinner } from '@twist/ui';
import type { Notify } from './project-notices';

type Command = 'newFile' | 'renameFile' | 'moveFile' | 'copyFile';
type Entry = { path: string; directory: boolean };
type Context = Entry & { target: HTMLElement; left: number; top: number };
type Options = {
  project?: Project; disabled: boolean; notify: Notify;
  busy: (active: boolean) => void;
  done: (request: FileMutation) => void;
};

export function useFileActions({ project, disabled, notify, busy, done }: Options) {
  const { t } = useLocale();
  const [context, show] = useState<Context>();
  const [dialog, select] = useState<{ command: Command; path: string; project: Project }>();
  useEffect(() => {
    show(undefined);
    select(undefined);
  }, [project?.id]);
  useEffect(() => { if (disabled) show(undefined); }, [disabled]);
  function start(command: Command, path: string) {
    if (project && !disabled) select({ command, path, project });
  }
  function locations(path: string) {
    if (!project || /(^|\/)\./.test(path)) return [];
    const { id, path: root } = project;
    async function copy(value: string) {
      try {
        await navigator.clipboard.writeText(value);
        notify('fileCopied', value, id);
      } catch { notify('copyFailed', path, id); }
    }
    return [
      { label: t('copyEntryName'), icon: <TextCursorInput size={14} />, run: () => copy(path.split('/').at(-1)!) },
      { label: t('copyRelativePath'), icon: <Link size={14} />, run: () => copy(path) },
      { label: t('copyAbsolutePath'), icon: <Clipboard size={14} />, run: () => copy(root.replace(/\/$/, '') + '/' + path) },
      { label: t('showInFinder'), icon: <FolderSearch size={14} />, run: () => {
        workspaceRequest(routes.files, id, { action: 'reveal', path }).catch(err => notify(err.message, path, id));
      } },
    ];
  }
  return {
    locations,
    menu(event: React.MouseEvent | React.KeyboardEvent, path: string, directory: boolean) {
      event.preventDefault();
      if (disabled || /(^|\/)\./.test(path)) return;
      const target = event.currentTarget as HTMLElement;
      const box = target.getBoundingClientRect();
      show({ target, path, directory, left: ('clientX' in event && event.clientX) || box.left,
        top: ('clientY' in event && event.clientY) || box.bottom });
    },
    create: <IconButton label={t('newFile')} disabled={disabled} onClick={() => start('newFile', '')}>
      <FilePlus2 size={14} />
    </IconButton>,
    popup: context && !disabled && <ActionMenu context={{ dismiss: () => show(undefined), target: context.target }}
      trigger={<span aria-hidden style={{ position: 'fixed', left: context.left, top: context.top, pointerEvents: 'none' }} />}
      items={[
        { label: t('newFile'), icon: <FilePlus2 size={14} />, run: () => start('newFile',
          context.directory ? context.path + '/' : context.path.slice(0, context.path.lastIndexOf('/') + 1)) },
        ...(context.directory ? [] : [
          { label: t('renameFile'), icon: <Pencil size={14} />, run: () => start('renameFile', context.path) },
          { label: t('moveFile'), icon: <FolderInput size={14} />, run: () => start('moveFile', context.path) },
          { label: t('copyFile'), icon: <Copy size={14} />, run: () => start('copyFile', context.path) },
        ]),
        ...locations(context.path),
      ]} />,
    dialog: dialog && dialog.project.id === project?.id && <FileDialog {...dialog} disabled={disabled}
      busy={busy} dismiss={() => select(undefined)} done={done} />,
  };
}

function FileDialog({ command, project, path, busy, disabled, done, dismiss }: Pick<Options, 'busy' | 'disabled' | 'done'> & {
  command: Command; project: Project; path: string; dismiss: () => void;
}) {
  const { t } = useLocale();
  const rename = command === 'renameFile';
  const create = command === 'newFile';
  const offset = path.lastIndexOf('/') + 1;
  const [value, change] = useState(rename ? path.slice(offset) : path);
  const [version, ready] = useState('');
  const [error, fail] = useState('');
  const [saving, save] = useState(false);
  const to = rename ? path.slice(0, offset) + value : value;
  const valid = value.trim() && to !== path && (!rename || !value.includes('/')) && (create || version);
  useEffect(() => {
    if (create) return;
    const controller = new AbortController();
    workspaceRequest<{ version: string }>(routes.files, project.id, { action: 'inspect', path }, controller.signal)
      .then(result => { if (!controller.signal.aborted) ready(result.version); })
      .catch(err => { if (!controller.signal.aborted) fail(err.message); });
    return () => controller.abort();
  }, [project.id, path, create]);
  async function submit() {
    if (!valid || saving || disabled) return;
    const projectVersion = project.version;
    const request: FileMutation = create ? { action: 'create', path: to, projectVersion } :
      { action: command === 'copyFile' ? 'copy' : 'move', path, version, to, projectVersion };
    busy(true);
    save(true);
    fail('');
    try {
      await workspaceRequest(routes.files, project.id, request);
      dismiss();
      done(request);
    } catch (err) {
      fail((err as Error).message);
    } finally {
      save(false);
      busy(false);
    }
  }
  const label = t(rename ? 'entryName' : 'targetFilePath');
  return <Modal title={t(command)} description={label} closeLabel={t('close')} onDismiss={() => { if (!saving) dismiss(); }}>
    <form className="project-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <p className="break-all text-sm">{project.name}{!create && ' · ' + path}</p>
      <input autoFocus aria-label={label} value={value} maxLength={512} disabled={saving}
        onFocus={event => {
          const dot = value.lastIndexOf('.');
          const start = rename ? 0 : offset;
          event.currentTarget.setSelectionRange(start, dot > start ? dot : value.length);
        }} onChange={event => change(event.target.value)} />
      {error && <p role="alert" className="error">{t(error)}</p>}
      <button className="action primary" disabled={!valid || saving || disabled}>
        {saving && <Spinner size={14} />}{t(command)}
      </button>
    </form>
  </Modal>;
}
