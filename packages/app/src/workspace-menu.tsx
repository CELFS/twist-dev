import { useEffect, useRef, useState } from 'react';
import { Download, Folder, FolderPlus, Folders, GitBranch, Link2, Plus, Terminal, Upload } from 'lucide-react';
import { useProjectAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import { IconButton, Modal, SelectMenu } from '@twist/ui';
import type { Project } from '@twist/types';
import { ProjectCandidates } from './project-candidates';
import { takeProjects, useFileDrop } from './project-drop';
import { addFolders, parseProfile, resolveProfile, type BoundProfile } from './workspace-profile';
import { savedWorkspaces, saveWorkspace } from './workspace-store';

export type Resolved = ReturnType<typeof resolveProfile>;

async function snapshot(file: File): Promise<BoundProfile> {
  try {
    if (file.size > 1048576) throw new Error();
    const profile = parseProfile(await file.text());
    return { profile, roots: profile.folders.map(() => '') };
  } catch { throw new Error('workspaceInvalid'); }
}

async function readDrop(data: DataTransfer) {
  const file = data.files[0];
  if (data.files.length === 1 && file && /\.(json|code-workspace)$/i.test(file.name) &&
    !data.items[0]?.webkitGetAsEntry?.()?.isDirectory) return snapshot(file);
  const result = await takeProjects();
  if (result.workspace) throw new Error('workspaceInvalid');
  return result;
}

interface Props {
  registered: Project[]; capture: (name: string) => BoundProfile;
  apply: (name: string, resolved?: Resolved, saved?: boolean) => void; blocked: boolean; name: string; revision?: number;
  shells: Resolved['shells']; start: (shell: Resolved['shells'][number]) => Promise<void>;
}

export function WorkspaceMenu(props: Props) {
  const { t } = useLocale();
  const [open, show] = useState(false);
  return <>
    <IconButton label={props.name || t('workspaces')} onClick={() => show(true)}><Folders size={16} /></IconButton>
    {open && <WorkspaceDialog {...props} close={() => show(false)} />}
  </>;
}

function WorkspaceDialog({ registered, capture, apply, blocked, name, revision, shells, start, close }: Props & { close: () => void }) {
  const { t } = useLocale();
  const [list] = useState(savedWorkspaces);
  const [label, rename] = useState(name);
  const [original, setOriginal] = useState(name);
  const [edit, change] = useState<BoundProfile>();
  const [binding, setBinding] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, warn] = useState('');
  const [selection, offer] = useState<Awaited<ReturnType<typeof takeProjects>>>();
  const [awaiting, waitFor] = useState<{ paths: string[]; group: string }>();
  const input = useRef<HTMLInputElement>(null);
  const mutation = useProjectAction();
  const locked = starting || mutation.isPending;
  const drop = useFileDrop(!blocked && !locked && !selection && !awaiting, false, readDrop, receive);
  function receive(result: Awaited<ReturnType<typeof readDrop>>) {
    warn('');
    if ('profile' in result) {
      if (edit && !result.profile.name) result.profile.name = label.trim();
      begin(result, '', !!result.roots.length);
      return;
    }
    const known = result.folders.filter(f => f.duplicate && registered.some(p => p.path === f.path));
    if (!binding) {
      const row = edit ?? capture(label);
      const next = addFolders(row, known.map(f => f.path), registered);
      change(next);
      if (result.folders.every(f => f.duplicate) && next.roots.length === row.roots.length) warn('duplicate');
    }
    if (result.folders.some(f => !f.duplicate)) offer(result);
  }
  const busy = blocked || locked || drop.busy;
  const disabled = busy || !!selection || !!awaiting;
  const roots = registered.filter(p => !p.parent && p.state !== 'missing');
  const choices = list.map(item => ({ label: item.profile.name, value: item.profile.name }));
  const available = roots.filter(p => !edit?.roots.includes(p.path));
  // Keep worktrees next to their parent without changing any imported folder indices.
  const folders = edit?.profile.folders.map((folder, index) => ({ ...folder, index })) ?? [];
  const bindings = folders.flatMap(folder => folder.parent === null ?
    [folder, ...folders.filter(child => child.parent === folder.index)] : []);
  useEffect(() => {
    if (!awaiting || !edit || !awaiting.paths.every(path => registered.some(p => p.path === path))) return;
    try { if (!binding) change(addFolders(edit, awaiting.paths, registered, awaiting.group)); }
    catch { warn('workspaceInvalid'); }
    waitFor(undefined);
  }, [awaiting, edit, registered, binding]);

  function begin(row: BoundProfile | undefined, source: string, rebind = false) {
    setBinding(rebind);
    setOriginal(source);
    rename(row?.profile.name ?? name);
    if (row && rebind) {
      const roots = row.roots.map((path, i) => registered.some(p => p.path === path && p.state !== 'missing' &&
        (!row.ids || row.ids[i] === p.id)) ? path : '');
      change({ ...row, ids: roots.map(path => registered.find(p => p.path === path)?.id ?? 0), roots: roots.map((path, i) => {
        const parent = row.profile.folders[i]!.parent;
        return parent === null || roots[parent] ? path : '';
      }) });
    } else change(row);
    warn('');
    drop.clearError();
  }
  function bind(row: BoundProfile, index: number, path: string) {
    if (path === row.roots[index]) return;
    const roots = row.roots.map((old, i) => i === index ? path : row.profile.folders[i]?.parent === index ? '' : old);
    const ids = roots.map((value, i) => value === row.roots[i] && row.ids ? row.ids[i]! :
      registered.find(p => p.path === value)?.id ?? 0);
    change({ ...row, roots, ids });
    warn('');
  }
  function commit(row: BoundProfile, save = false) {
    if (disabled) return;
    try {
      const profile = parseProfile(JSON.stringify(row.profile));
      if (!profile.name) throw new Error();
      const resolved = resolveProfile({ ...row, profile }, registered);
      if (save) {
        if (profile.name !== original && list.some(item => item.profile.name === profile.name)) throw new Error('workspaceChanged');
        resolved.revision = saveWorkspace({ profile, roots: row.roots, ids: resolved.projects.map(p => p.id) },
          original, original === name ? revision : row.revision);
      } else if (savedWorkspaces().find(item => item.profile.name === profile.name)?.revision !== row.revision) {
        throw new Error('workspaceChanged');
      }
      apply(profile.name, resolved, save);
      close();
    } catch (reason) {
      if (!save && reason instanceof Error && reason.message === 'workspaceInvalid') begin(row, row.profile.name, true);
      warn(reason instanceof Error && reason.message === 'workspaceChanged' ? 'workspaceChanged' : 'workspaceInvalid');
    }
  }
  function exportFile() {
    try {
      const profile = capture(label.trim() || name || t('defaultWorkspace')).profile;
      const json = JSON.stringify(parseProfile(JSON.stringify(profile)), null, 2);
      const data = new Blob([json], { type: 'application/json' });
      if (data.size >= 1048576) throw new Error('workspaceInvalid');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data);
      link.download = 'twist.workspace.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch { warn('workspaceInvalid'); }
  }
  function add(path?: string) {
    try {
      const row = edit ?? capture(label);
      change(path ? addFolders(row, [path], registered) : row);
      warn('');
      drop.clearError();
    } catch { warn('workspaceInvalid'); }
  }
  function pick() {
    drop.clearError();
    warn('');
    mutation.mutate({ action: 'choose', source: 'folder' }, {
      onSuccess: result => {
        if (!result?.folders.length) return;
        try { receive({ ...result, workspace: false }); }
        catch { warn('workspaceInvalid'); }
      },
      onError: reason => warn(reason.message),
    });
  }
  const issue = drop.error || error;
  return <Modal title={t('workspaces')} closeLabel={t('close')} onDismiss={() => { if (!locked) close(); }}
    description={blocked ? t('workspaceBlocked') : t(binding ? 'workspaceBinding' : 'workspaceHint')}>
    <div className="workspace-options" data-compact={!blocked && !binding && !shells.length || undefined}>
      <label>{t('workspaceName')}
        <input autoFocus value={label} maxLength={100} disabled={busy}
          onChange={event => rename(event.target.value)} />
      </label>
      <div className="folder-drop" {...drop.handlers} data-dragging={drop.over || undefined} aria-busy={drop.busy}>
        {edit && !!edit.roots.length && <div className="workspace-bindings custom-scrollbar">
          {bindings.map(({ index: i, ...f }) => <div key={i} title={edit.roots[i]}>
            <span className="flex min-w-0 items-center gap-1" title={f.name}>
              {f.parent !== null && <GitBranch size={14} aria-hidden className="muted shrink-0" />}
              <span className="truncate">{f.name}</span>
            </span>
            <SelectMenu label={t('rebind') + ' · ' + f.name} value={edit.roots[i]!}
              disabled={disabled || (f.parent !== null && !edit.roots[f.parent])}
              options={[{ value: '', label: t('rebind') }, ...(f.parent === null ? roots : registered.filter(p => p.parent && p.state !== 'missing' &&
                registered.find(item => item.id === p.parent)?.path === edit.roots[f.parent!]))
                .map(p => ({ value: p.path, label: p.path, disabled: p.path !== edit.roots[i] && edit.roots.includes(p.path) }))]}
              onChange={value => bind(edit, i, value)} />
          </div>)}
        </div>}
        {typeof window !== 'undefined' && window.twistProjectDrop && <p>{t('dropProject')}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <button className="action" disabled={disabled} onClick={pick}><FolderPlus size={15} />{t('pickProjectFolders')}</button>
          {!binding && (!edit ? <button className="action" disabled={disabled || !roots.length} onClick={() => add()}>
            <Folder size={15} />{t('chooseFolders')}
          </button> : <SelectMenu label={t('chooseFolders')} disabled={disabled || !available.length} value=""
            trigger={<button className="action"><Folder size={15} />{t('chooseFolders')}</button>}
            options={available.map(p => ({ value: p.path, label: p.path }))} onChange={add} />)}
        </div>
      </div>
      {selection && <div className="workspace-register">
        <strong>{t('addProject')}</strong>
        <p className="muted">{t('trustedOnly')}</p>
        <ProjectCandidates key={selection.token} selection={selection} busy={busy} groups={binding ? undefined : edit?.profile.groups}
          reveal={index => {
            warn('');
            mutation.mutate({ action: 'revealCandidate', token: selection.token, index }, { onError: reason => warn(reason.message) });
          }} confirm={(indexes, group) => {
          mutation.mutate({ action: 'import', indexes, token: selection.token }, {
            onSuccess: () => {
              waitFor({ paths: indexes.map(i => selection.folders[i]!.path), group });
              offer(undefined);
              warn('');
            },
            onError: reason => { offer(undefined); warn(reason.message); },
          });
        }} />
      </div>}
      {awaiting && <p role="status">{t('loading')}</p>}
      {edit && !!edit.profile.shells.length && <details>
        <summary>{t('shellTemplates')}</summary>
        {edit.profile.shells.map((shell, i) => <label key={i}>
          {edit.profile.folders[shell.project]?.name} · {shell.name || i + 1}
          <input value={shell.relative} placeholder={t('relativeShell')} aria-label={t('relativeShell')} disabled={disabled}
            onChange={event => change({ ...edit, profile: { ...edit.profile, shells: edit.profile.shells.map((s, j) =>
              i === j ? { ...s, relative: event.target.value } : s) } })} />
        </label>)}
      </details>}
      {!edit && !!shells.length && <details>
        <summary>{t('shellTemplates')}</summary>
        {shells.map((s, i) => {
          const project = registered.find(p => p.id === s.project);
          return <button key={i} className="action" title={project?.path} disabled={disabled || !project || project.state === 'missing'}
            onClick={async () => {
              setStarting(true);
              try { await start(s); close(); } catch { warn('workspaceInvalid'); } finally { setStarting(false); }
            }}><Terminal size={14} />{project?.name} / {s.relative} · {s.name || i + 1}</button>;
        })}
      </details>}
      {issue && <p role="alert" className="error">{t(issue)}</p>}
      <footer>
        {!edit ? <div className="workspace-actions">
          <SelectMenu label={t('workspaces')} value={name} disabled={disabled || !choices.length && !name}
            options={[{ label: t('defaultWorkspace'), value: '' }, ...choices]}
            onChange={value => {
              if (value === name) return;
              if (!value) { apply(''); close(); }
              else commit(list.find(row => row.profile.name === value)!);
            }} />
          <IconButton label={t('createWorkspace')} disabled={disabled}
            onClick={() => begin({ roots: [], profile: parseProfile('{"folders":[]}') }, '')}><Plus size={16} /></IconButton>
          {!!choices.length && <SelectMenu label={t('rebind')} disabled={disabled} value="" options={choices}
            trigger={<button aria-label={t('rebind')} title={t('rebind')} className="icon-button"><Link2 size={15} /></button>}
            onChange={value => begin(list.find(row => row.profile.name === value), value, true)} />}
          <input type="file" hidden ref={input} accept=".json,.code-workspace" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void drop.load(() => snapshot(file));
          }} />
          <IconButton label={t('importWorkspace')} disabled={disabled} onClick={() => input.current?.click()}><Upload size={15} /></IconButton>
          <IconButton label={t('exportWorkspace')} disabled={locked || drop.busy} onClick={exportFile}><Download size={15} /></IconButton>
        </div> : <button className="action" disabled={locked || drop.busy} onClick={() => {
          if (selection) { offer(undefined); warn(''); }
          else { waitFor(undefined); begin(undefined, name); }
        }}>{t('cancel')}</button>}
        <button className="action primary" disabled={disabled || !label.trim() || edit?.roots.includes('')} onClick={() => {
          try {
            commit(edit ? { ...edit, profile: { ...edit.profile, name: label.trim() } } : capture(label.trim()), true);
          } catch { warn('workspaceInvalid'); }
        }}>{t('saveWorkspace')}</button>
      </footer>
    </div>
  </Modal>;
}
