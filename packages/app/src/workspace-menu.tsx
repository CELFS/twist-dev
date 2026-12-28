import { useState } from 'react';
import { Download, Folders, Plus, Terminal } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton, Modal, SelectMenu } from '@twist/ui';
import type { Project } from '@twist/types';
import { parseProfile, resolveProfile, type BoundProfile } from './workspace-profile';

const store = 'twist.workspaceProfiles';
export type Resolved = ReturnType<typeof resolveProfile>;
function saved() {
  try {
    const rows: BoundProfile[] = JSON.parse(localStorage.getItem(store) || '[]');
    return rows.map(row => ({ profile: parseProfile(JSON.stringify(row.profile)), roots: row.roots }));
  } catch { return []; }
}

export function WorkspaceMenu({ registered, capture, apply, blocked, name, shells, start }: {
  registered: Project[]; capture: (name: string) => BoundProfile;
  apply: (name: string, resolved?: Resolved) => void; blocked: boolean; name: string;
  shells: Resolved['shells']; start: (shell: Resolved['shells'][number]) => Promise<void>;
}) {
  const { t } = useLocale();
  const [open, show] = useState(false);
  const [list, setList] = useState<BoundProfile[]>([]);
  const [label, rename] = useState('');
  const [original, setOriginal] = useState('');
  const [edit, change] = useState<BoundProfile>();
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState(false);
  function commit(row: BoundProfile, save = false) {
    if (blocked || busy) return;
    try {
      const profile = parseProfile(JSON.stringify(row.profile));
      if (!profile.name) throw new Error();
      const resolved = resolveProfile({ ...row, profile }, registered);
      if (save) {
        const next = list.filter(item => item.profile.name !== profile.name);
        if (next.length !== list.length && profile.name !== (edit ? original : name)) throw new Error();
        localStorage.setItem(store, JSON.stringify([...next, { ...row, profile }]));
      }
      apply(profile.name, resolved);
      show(false);
    } catch { warn(true); }
  }
  function exportFile() {
    try {
      const json = JSON.stringify(capture(label.trim() || name || t('defaultWorkspace')).profile, null, 2);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      link.download = 'twist.workspace.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch { warn(true); }
  }
  const roots = registered.filter(p => !p.parent && p.state !== 'missing');
  return <>
    <IconButton label={name || t('workspaces')} onClick={() => {
      setList(saved()); change(undefined); warn(false); rename(name); show(true);
    }}><Folders size={16} /></IconButton>
    {open && <Modal title={t('workspaces')} closeLabel={t('close')} onDismiss={() => !busy && show(false)}
      description={blocked ? t('workspaceBlocked') : t('workspaceHint')}>
      <div className="workspace-options">
        {!edit && <>
          <button className="action" disabled={blocked || busy || !name}
            onClick={() => { apply(''); show(false); }}>{t('defaultWorkspace')}</button>
          {list.map(item => <div className="flex gap-2" key={item.profile.name}>
            <button className="action truncate" disabled={blocked || busy} onClick={() => commit(item)}>{item.profile.name}</button>
            <button className="action" onClick={() => { setOriginal(item.profile.name); change(item); rename(item.profile.name); warn(false); }}>{t('rebind')}</button>
          </div>)}
          <button className="action" disabled={blocked || busy} onClick={() => {
            setOriginal(''); rename(''); change({ roots: [], profile: parseProfile('{"folders":[]}') });
          }}>{t('createWorkspace')}</button>
          <button className="action" disabled={blocked || busy} onClick={() => {
            try { setOriginal(name); change(capture(label)); } catch { warn(true); }
          }}><Plus size={14} />{t('chooseFolders')}</button>
          <label>{t('importWorkspace')}<input type="file" className="block max-w-full" accept=".json,.code-workspace"
            onChange={async event => {
              const input = event.target;
              const file = input.files?.[0];
              if (!file) return;
              input.value = '';
              try {
                if (file.size > 1048576) throw new Error();
                const profile = parseProfile(await file.text());
                setOriginal(''); rename(profile.name); change({ profile, roots: profile.folders.map(() => '') }); warn(false);
              } catch { warn(true); }
            }} /></label>
          <button type="button" className="action" onClick={exportFile}><Download size={14} />{t('exportWorkspace')}</button>
          {!!shells.length && <h3>{t('shellTemplates')}</h3>}
          {shells.map((s, i) => <button key={i} className="action" disabled={blocked || busy} onClick={async () => {
            setBusy(true);
            try { await start(s); show(false); } catch { warn(true); } finally { setBusy(false); }
          }}><Terminal size={14} />{registered.find(p => p.id === s.project)?.name} / {s.relative} · {s.name || i + 1}</button>)}
        </>}
        {edit && <>
          {edit.profile.folders.map((f, i) => <label key={i}>{f.name}
            <SelectMenu label={t('rebind')} value={edit.roots[i]!} disabled={busy}
              options={(f.parent === null ? roots : registered.filter(p => p.parent &&
                registered.find(item => item.id === p.parent)?.path === edit.roots[f.parent!])).map(p => ({ value: p.path, label: p.path }))}
              onChange={value => change({ ...edit, roots: edit.roots.map((v, j) => j === i ? value : v) })} />
          </label>)}
          <SelectMenu label={t('addProject')} disabled={busy} value="" options={roots.filter(p => !edit.roots.includes(p.path))
            .map(p => ({ value: p.path, label: p.path }))} onChange={path => {
              const project = roots.find(p => p.path === path)!;
              const added = [project, ...registered.filter(p => p.parent === project.id && p.state !== 'missing')];
              const { profile } = edit;
              const index = profile.folders.length;
              change({ roots: [...edit.roots, ...added.map(p => p.path)], profile: { ...profile,
                folders: [...profile.folders, ...added.map(p => ({ name: p.name, parent: p.parent ? index : null }))],
                groups: profile.groups.map(g => g.name ? g : { ...g, ids: [...g.ids, index] }) } });
            }} />
          {edit.profile.shells.map((shell, i) => <label key={i}>
            {edit.profile.folders[shell.project]?.name} · {shell.name || i + 1}
            <input value={shell.relative} placeholder={t('relativeShell')} aria-label={t('relativeShell')}
              onChange={event => change({ ...edit, profile: { ...edit.profile, shells: edit.profile.shells.map((s, j) =>
                i === j ? { ...s, relative: event.target.value } : s) } })} />
          </label>)}
          <button className="action" onClick={() => { change(undefined); rename(name); }}>{t('cancel')}</button>
        </>}
        <input value={label} maxLength={100} placeholder={t('workspaceName')} aria-label={t('workspaceName')}
          onChange={event => rename(event.target.value)} />
        <button className="action primary" disabled={blocked || busy || !label.trim()} onClick={() => {
          try {
            commit(edit ? { ...edit, profile: { ...edit.profile, name: label.trim() } } : capture(label.trim()), true);
          } catch { warn(true); }
        }}>{t('saveWorkspace')}</button>
        {error && <p role="alert" className="error">{t('workspaceInvalid')}</p>}
      </div>
    </Modal>}
  </>;
}
