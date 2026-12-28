import { useEffect, useRef, useState } from 'react';
import { Download, Folder, FolderPlus, Folders, Link2, Plus, Terminal, Upload } from 'lucide-react';
import { useProjectAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import { IconButton, Modal, SelectMenu } from '@twist/ui';
import type { Project } from '@twist/types';
import { ProjectCandidates } from './project-candidates';
import { takeProjects, useFileDrop } from './project-drop';
import { addFolders, parseProfile, resolveProfile, type BoundProfile } from './workspace-profile';

const store = 'twist.workspaceProfiles';
export type Resolved = ReturnType<typeof resolveProfile>;
export function savedWorkspaces() {
  try {
    const rows: BoundProfile[] = JSON.parse(localStorage.getItem(store) || '[]');
    return rows.map(row => ({ profile: parseProfile(JSON.stringify(row.profile)), roots: row.roots }));
  } catch { return []; }
}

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
  apply: (name: string, resolved?: Resolved, saved?: boolean) => void; blocked: boolean; name: string;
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

function WorkspaceDialog({ registered, capture, apply, blocked, name, shells, start, close }: Props & { close: () => void }) {
  const { t } = useLocale();
  const [list] = useState(savedWorkspaces);
  const [label, rename] = useState(name);
  const [original, setOriginal] = useState(name);
  const [edit, change] = useState<BoundProfile>();
  const [starting, setStarting] = useState(false);
  const [error, warn] = useState('');
  const [selection, offer] = useState<Awaited<ReturnType<typeof takeProjects>>>();
  const [awaiting, waitFor] = useState<string[]>();
  const input = useRef<HTMLInputElement>(null);
  const mutation = useProjectAction();
  const locked = starting || mutation.isPending;
  const drop = useFileDrop(!blocked && !locked && !selection && !awaiting, false, readDrop, receive);
  function receive(result: Awaited<ReturnType<typeof readDrop>>) {
    warn('');
    if ('profile' in result) {
      if (edit && !result.profile.name) result.profile.name = label.trim();
      begin(result, '');
      return;
    }
    const known = result.folders.filter(f => f.duplicate && registered.some(p => p.path === f.path));
    const row = edit ?? capture(label);
    const next = addFolders(row, known.map(f => f.path), registered);
    change(next);
    if (result.folders.some(f => !f.duplicate)) offer(result);
    else if (next.roots.length === row.roots.length) warn('duplicate');
  }
  const busy = blocked || locked || drop.busy;
  const disabled = busy || !!selection || !!awaiting;
  const roots = registered.filter(p => !p.parent && p.state !== 'missing');
  const choices = list.map(item => ({ label: item.profile.name, value: item.profile.name }));
  const available = roots.filter(p => !edit?.roots.includes(p.path));
  useEffect(() => {
    if (!awaiting || !edit || !awaiting.every(path => registered.some(p => p.path === path))) return;
    try { change(addFolders(edit, awaiting, registered)); }
    catch { warn('workspaceInvalid'); }
    waitFor(undefined);
  }, [awaiting, edit, registered]);

  function begin(row: BoundProfile | undefined, source: string) {
    setOriginal(source);
    rename(row?.profile.name ?? name);
    change(row);
    warn('');
    drop.clearError();
  }
  function commit(row: BoundProfile, save = false) {
    if (disabled) return;
    try {
      const profile = parseProfile(JSON.stringify(row.profile));
      if (!profile.name) throw new Error();
      const resolved = resolveProfile({ ...row, profile }, registered);
      if (save) {
        const next = list.filter(item => item.profile.name !== profile.name);
        if (next.length !== list.length && profile.name !== original) throw new Error();
        localStorage.setItem(store, JSON.stringify([...next, { ...row, profile }]));
      }
      apply(profile.name, resolved, save);
      close();
    } catch { warn('workspaceInvalid'); }
  }
  function exportFile() {
    try {
      const json = JSON.stringify(capture(label.trim() || name || t('defaultWorkspace')).profile, null, 2);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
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
    description={blocked ? t('workspaceBlocked') : t('workspaceHint')}>
    <div className="workspace-options" data-compact={!blocked && !edit?.roots.includes('') && !shells.length || undefined}>
      <label>{t('workspaceName')}
        <input autoFocus value={label} maxLength={100} disabled={busy}
          onChange={event => rename(event.target.value)} />
      </label>
      <div className="folder-drop" {...drop.handlers} data-dragging={drop.over || undefined} aria-busy={drop.busy}>
        {edit && !!edit.roots.length && <div className="workspace-bindings custom-scrollbar">
          {edit.profile.folders.map((f, i) => <div key={i} title={edit.roots[i]}>
            <span className="truncate" title={f.name}>{f.name}</span>
            <SelectMenu label={t('rebind') + ' · ' + f.name} value={edit.roots[i]!} disabled={disabled}
              options={(f.parent === null ? roots : registered.filter(p => p.parent && p.state !== 'missing' &&
                registered.find(item => item.id === p.parent)?.path === edit.roots[f.parent!]))
                .map(p => ({ value: p.path, label: p.path }))}
              onChange={value => change({ ...edit, roots: edit.roots.map((v, j) => j === i ? value :
                edit.profile.folders[j]?.parent === i && value !== edit.roots[i] ? '' : v) })} />
          </div>)}
        </div>}
        {typeof window !== 'undefined' && window.twistProjectDrop && <p>{t('dropProject')}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <button className="action" disabled={disabled} onClick={pick}><FolderPlus size={15} />{t('pickFolder')}</button>
          {!edit ? <button className="action" disabled={disabled || !roots.length} onClick={() => add()}>
            <Folder size={15} />{t('chooseFolders')}
          </button> : <SelectMenu label={t('chooseFolders')} disabled={disabled || !available.length} value=""
            trigger={<button className="action"><Folder size={15} />{t('chooseFolders')}</button>}
            options={available.map(p => ({ value: p.path, label: p.path }))} onChange={add} />}
        </div>
      </div>
      {selection && <div className="workspace-register">
        <strong>{t('addProject')}</strong>
        <p className="muted">{t('trustedOnly')}</p>
        <ProjectCandidates key={selection.token} selection={selection} busy={busy} confirm={indexes => {
          mutation.mutate({ action: 'import', indexes, token: selection.token }, {
            onSuccess: () => {
              waitFor(indexes.map(i => selection.folders[i]!.path));
              offer(undefined);
              warn('');
            },
            onError: reason => { offer(undefined); warn(reason.message); },
          });
        }} />
      </div>}
      {awaiting && <p role="status">{t('loading')}</p>}
      {edit?.profile.shells.map((shell, i) => <label key={i}>
        {edit.profile.folders[shell.project]?.name} · {shell.name || i + 1}
        <input value={shell.relative} placeholder={t('relativeShell')} aria-label={t('relativeShell')} disabled={disabled}
          onChange={event => change({ ...edit, profile: { ...edit.profile, shells: edit.profile.shells.map((s, j) =>
            i === j ? { ...s, relative: event.target.value } : s) } })} />
      </label>)}
      {!edit && !!shells.length && <details>
        <summary>{t('shellTemplates')}</summary>
        {shells.map((s, i) => <button key={i} className="action" disabled={disabled} onClick={async () => {
          setStarting(true);
          try { await start(s); close(); } catch { warn('workspaceInvalid'); } finally { setStarting(false); }
        }}><Terminal size={14} />{registered.find(p => p.id === s.project)?.name} / {s.relative} · {s.name || i + 1}</button>)}
      </details>}
      {issue && <p role="alert" className="error">{t(issue)}</p>}
      <footer>
        {!edit ? <div className="workspace-actions">
          <SelectMenu label={t('workspaces')} value={name} disabled={disabled || !choices.length && !name}
            options={[{ label: t('defaultWorkspace'), value: '' }, ...choices]}
            onChange={value => {
              if (!value) { apply(''); close(); }
              else commit(list.find(row => row.profile.name === value)!);
            }} />
          <IconButton label={t('createWorkspace')} disabled={disabled}
            onClick={() => begin({ roots: [], profile: parseProfile('{"folders":[]}') }, '')}><Plus size={16} /></IconButton>
          {!!choices.length && <SelectMenu label={t('rebind')} disabled={disabled} value="" options={choices}
            trigger={<button aria-label={t('rebind')} title={t('rebind')} className="icon-button"><Link2 size={15} /></button>}
            onChange={value => begin(list.find(row => row.profile.name === value), value)} />}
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
