import { useEffect, useRef, useState } from 'react';
import { FileCode, FolderPlus, Trash2 } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Manager, Project, ProjectAction, Selection } from '@twist/types';
import { Choice, Modal, SelectMenu } from '@twist/ui';

export type DialogState = { kind: 'add'; initial?: Selection & { workspace: boolean } } | { kind: 'save'; project: Project; focusPort?: boolean } | {
  kind: 'remove' | 'install' | 'syncEnv';
  project: Project;
};

interface Props {
  dialog: DialogState;
  projects: Project[];
  busy: boolean;
  error: string;
  close: () => void;
  remove: (project: Project) => void;
  send: (action: ProjectAction, success: (result: Selection | null) => void) => void;
}

function AddProjects({ busy, send, close, dialog }: Props) {
  const { t } = useLocale();
  const initial = dialog.kind === 'add' ? dialog.initial : undefined;
  const [selection, setSelection] = useState<Selection | undefined>(initial);
  const [checked, setChecked] = useState<number[]>(initial && !initial.workspace && initial.folders.length === 1 &&
    !initial.folders[0]?.duplicate ? [0] : []);
  function choose(source: 'folder' | 'workspace') {
    send({ action: 'choose', source }, result => {
      if (!result?.folders.length) return;
      setSelection(result);
      setChecked(source === 'folder' && !result.folders[0]?.duplicate ? [0] : []);
    });
  }
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button className="action" disabled={busy} onClick={() => choose('folder')}><FolderPlus size={15} />{t('pickFolder')}</button>
        <button className="action" disabled={busy} onClick={() => choose('workspace')}><FileCode size={15} />{t('pickWorkspace')}</button>
      </div>
      {typeof window !== 'undefined' && window.twistProjectDrop && <p className="mt-2 text-xs muted">{t('dropProject')}</p>}
      {selection && <>
        <div className="candidates custom-scrollbar">
          {selection.folders.map((item, i) => (
            <label key={i}>
              <input type="checkbox" disabled={busy || item.duplicate} checked={checked.includes(i)}
                onChange={e => setChecked(e.target.checked ? [...checked, i] : checked.filter(n => n !== i))} />
              <span>{item.name} {item.duplicate && t('duplicate')}<small>{item.path}</small></span>
            </label>
          ))}
        </div>
        <button className="action primary" disabled={busy || !checked.length}
          onClick={() => send({ action: 'import', indexes: checked, token: selection.token }, close)}>
          {t('importProjects')} ({checked.length})
        </button>
      </>}
    </>
  );
}

function RemoveProject({ project, busy, remove }: Pick<Props, 'busy' | 'remove'> & { project: Project }) {
  const { t } = useLocale();
  if (project.parent || project.managed) return null;
  return <button type="button" className="action error" disabled={busy} onClick={() => remove(project)}>
    <Trash2 size={15} aria-hidden />{t('remove')}
  </button>;
}

function ProjectSettings({ project, dialog, busy, send, close, remove }: Props & { project: Project }) {
  const { t } = useLocale();
  const [name, setName] = useState(project.name);
  const [group, setGroup] = useState(project.group);
  const portField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (dialog.kind === 'save' && dialog.focusPort) {
      portField.current?.focus();
      portField.current?.select();
    }
  }, [dialog]);
  const [port, setPort] = useState(String(project.port ?? ''));
  const [manager, setManager] = useState<Manager>(project.manager);
  const [script, setScript] = useState(project.port ? project.script || '@auto' : '');
  const options = [{ value: '', label: t('off') }];
  if (project.automatic) options.push({ value: '@auto', label: t('automatic') });
  options.push(...project.scripts.map(value => ({ value, label: value })));
  const valid = options.some(o => o.value === script) && (!script || /^\d+$/.test(port) && +port > 0 && +port <= 65535);
  return (
    <form className="project-form" onSubmit={e => {
      e.preventDefault();
      if (!valid || busy || !name.trim()) return;
      send({ action: 'save', id: project.id, version: project.version, name, group,
        port: script ? Number(port) : null, manager, script: script === '@auto' ? '' : script }, close);
    }}>
      <label>{t('projectName')}<input required value={name} onChange={e => setName(e.target.value)} /></label>
      {!project.parent && <label>{t('group')}<input value={group} onChange={e => setGroup(e.target.value)} /></label>}
      {options.length > 1 || project.port ? <>
        <div>{t('startScript')}<SelectMenu label={t('startScript')} value={script} options={options} onChange={setScript} /></div>
        {script && <>
          <label>{t('port')}<input ref={portField} inputMode="numeric" value={port} onChange={e => setPort(e.target.value)} /></label>
          {script !== '@auto' && <>
            <Choice label={t('manager')} disabled={busy} value={manager} onChange={setManager}
              choices={(['npm', 'pnpm', 'yarn'] as const).map(value => ({ value, label: value }))} />
            <p className="muted">{t('scriptHint')}</p>
          </>}
        </>}
      </> : null}
      {project.changed && <p className="error">{t('changedScript')}</p>}
      <footer className="flex flex-wrap items-center gap-2">
        <RemoveProject project={project} busy={busy} remove={remove} />
        <button type="submit" className="action primary ml-auto" disabled={busy || !name.trim() || !valid}>{t('save')}</button>
      </footer>
    </form>
  );
}

export function ProjectDialog(props: Props) {
  const { t } = useLocale();
  const { dialog, projects, busy, close, error, send } = props;
  const confirming = useRef(false);
  useEffect(() => { if (!busy) confirming.current = false; }, [busy, dialog, error]);
  const project = dialog.kind === 'add' ? null : dialog.project;
  const parent = projects.find(p => p.id === project?.parent);
  const labels = { add: 'addProject', save: 'projectSettings', syncEnv: 'syncEnv', install: 'install', remove: 'remove' };
  const title = t(labels[dialog.kind]);
  return (
    <Modal title={title} description={project?.path ?? t('trustedOnly')} closeLabel={t('close')} onDismiss={close}>
      {dialog.kind === 'add' ? <AddProjects key={dialog.initial?.token} {...props} /> :
        dialog.kind === 'save' ? dialog.project.state === 'missing' ? <>
          <p className="error mb-2">{t('missing')}</p>
          <RemoveProject project={dialog.project} busy={busy} remove={props.remove} />
        </> : <ProjectSettings {...props} project={dialog.project} /> :
        <div className="confirm-action">
          <p>{dialog.project.name} · {dialog.project.branch || dialog.project.commit}</p>
          {dialog.kind === 'syncEnv' && <p>{t('copyFrom', { path: parent?.path })}</p>}
          {dialog.kind === 'install' && <>
            <code>pnpm install --frozen-lockfile</code>
            <p>{t('installHint', { version: dialog.project.installVersion })}</p>
          </>}
          {dialog.kind === 'remove' && <p>{t('removeHint')}</p>}
          <footer className="flex flex-wrap justify-end gap-2">
            {dialog.kind === 'remove' && <button type="button" className="action" disabled={busy} onClick={close}>{t('cancel')}</button>}
            <button type="button" className={dialog.kind === 'remove' ? 'action error' : 'action primary'} disabled={busy}
              onClick={() => {
                if (busy || confirming.current) return;
                confirming.current = true;
                send({ action: dialog.kind, id: dialog.project.id, version: dialog.project.version }, close);
              }}>
              {title}
            </button>
          </footer>
        </div>}
      {error && <p className="error mt-3 text-sm" role="alert">{error}</p>}
    </Modal>
  );
}
