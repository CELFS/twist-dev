import { useEffect, useRef, useState } from 'react';
import { FileCode, FolderPlus, Trash2 } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Manager, Project, ProjectAction, ProjectGroup, Selection } from '@twist/types';
import { Choice, Modal, SelectMenu } from '@twist/ui';
import { CandidateDetails, ProjectImportActions } from './project-candidates';

export type DialogState = { kind: 'add'; initial?: Selection & { workspace: boolean } } | { kind: 'save'; project: Project; focusPort?: boolean } | {
  kind: 'remove' | 'install' | 'syncEnv';
  project: Project;
};

interface Props {
  dialog: DialogState;
  projects: Project[];
  groups: ProjectGroup[];
  filter: string;
  busy: boolean;
  dragging: boolean;
  error: string;
  close: () => void;
  remove: (project: Project) => void;
  send: (action: ProjectAction, success?: (result: Selection | null) => void) => void;
}

function AddProjects({ busy, send, close, dialog, dragging, groups, filter }: Props) {
  const { t } = useLocale();
  const initial = dialog.kind === 'add' ? dialog.initial : undefined;
  const [selection, setSelection] = useState(initial);
  const indexes = selection?.folders.flatMap((item, index) => item.duplicate || item.invalid ? [] : [index]) ?? [];
  function choose(source: 'folder' | 'workspace') {
    send({ action: 'choose', source }, result => {
      if (!result?.folders.length) return;
      setSelection({ ...result, workspace: source === 'workspace' });
    });
  }
  return (
    <div className="add-projects">
      <div className="folder-drop" data-dragging={dragging || undefined}>
        {selection && <div key={selection.token} className="candidates custom-scrollbar" role="status">
          {selection.folders.map((item, i) => <CandidateDetails key={i} item={item} busy={busy}
            reveal={() => send({ action: 'revealCandidate', token: selection.token, index: i })} />)}
        </div>}
        <div className="flex flex-wrap justify-center gap-2">
          <button className="action" disabled={busy} onClick={() => choose('folder')}><FolderPlus size={15} />{t('pickProjectFolders')}</button>
          <button className="action" disabled={busy} onClick={() => choose('workspace')}><FileCode size={15} />{t('pickWorkspace')}</button>
        </div>
        {(!selection || dragging) && typeof window !== 'undefined' && window.twistProjectDrop && <p>{t('dropProject')}</p>}
      </div>
      {selection && indexes.length > 0 &&
        <ProjectImportActions key={selection.token} selection={selection} busy={busy}
          groups={groups} initial={filter} indexes={indexes}
          label={indexes.length === 1 ? t('addProject') : t('addProjectCount', { count: indexes.length })}
          confirm={(indexes, group) => send({ action: 'import', indexes, group, token: selection.token }, close)} />}
    </div>
  );
}

function RemoveProject({ project, busy, remove }: Pick<Props, 'busy' | 'remove'> & { project: Project }) {
  const { t } = useLocale();
  if (project.parent || project.managed) return null;
  return <button type="button" className="action error" disabled={busy} onClick={() => remove(project)}>
    <Trash2 size={15} aria-hidden />{t('remove')}
  </button>;
}

function ProjectSettings({ project, dialog, groups, busy, send, close, remove }: Props & { project: Project }) {
  const { t } = useLocale();
  const [name, setName] = useState(project.name);
  const [mainReminder, remind] = useState(project.mainReminder);
  const names = groups.map(item => item.name).filter(Boolean);
  const [selectedGroup, setSelectedGroup] = useState(project.group);
  const [newGroup, setNewGroup] = useState<string>();
  const creating = newGroup !== undefined;
  const group = newGroup?.trim() ?? selectedGroup;
  const duplicate = creating && names.includes(group);
  const missing = !creating && !!group && !names.includes(group);
  const validGroup = !!project.parent || (creating ? !!group && !duplicate : !missing);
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
  const valid = validGroup && options.some(o => o.value === script) && (!script || /^\d+$/.test(port) && +port > 0 && +port <= 65535);
  return (
    <form className="project-form" onSubmit={e => {
      e.preventDefault();
      if (!valid || busy || !name.trim()) return;
      send({ action: 'save', id: project.id, version: project.version, name, group, mainReminder,
        port: script ? Number(port) : null, manager, script: script === '@auto' ? '' : script }, close);
    }}>
      <label>{t('projectName')}<input required value={name} onChange={e => setName(e.target.value)} /></label>
      {!project.parent && <div>
        {t(creating ? 'groupName' : 'group')}
        <div className="project-group-field flex items-center gap-2 min-w-0">
          {creating ? <input className="min-w-0" aria-label={t('groupName')} autoFocus required maxLength={80}
            disabled={busy} value={newGroup} onChange={e => setNewGroup(e.target.value)} /> :
            <SelectMenu label={t('group')} value={selectedGroup} disabled={busy} onChange={setSelectedGroup}
              options={[{ label: t('ungrouped'), value: '' }, ...names.map(value => ({ label: value, value }))]} />}
          <button type="button" className="action shrink-0" disabled={busy}
            onClick={() => setNewGroup(creating ? undefined : '')}>{t(creating ? 'cancel' : 'createGroup')}</button>
        </div>
        {duplicate && <p role="alert" className="error">{t('duplicateGroup')}</p>}
        {missing && <p role="alert" className="error">{t('outdated')}</p>}
      </div>}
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
      {(project.branch || project.commit) && <div>{t('mainReminder')}
        <Choice label={t('mainReminder')} disabled={busy}
          value={mainReminder ? 'on' : 'off'} onChange={value => remind(value === 'on')}
          choices={[{ value: 'off', label: t('reminderOff') }, { value: 'on', label: t('reminderOn') }]} />
      </div>}
      {project.readIssue && <p className="error">{t(project.readIssue)}</p>}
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
