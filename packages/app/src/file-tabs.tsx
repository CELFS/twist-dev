import { useLayoutEffect, useRef } from 'react';
import { Folder, Pin, PinOff, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { OpenFile } from '@twist/types';
import { IconButton } from '@twist/ui';
import { ChangeIcon } from './change-icon';

export function fileTab({ project, path, preview = false, pinned = false, closed = false,
  editing = false, file, editor }: Pick<OpenFile, 'project' | 'path'> & Partial<OpenFile>) {
  return { project, path, preview, pinned, closed, editing: { current: editing },
    draft: { current: file }, position: { current: editor } };
}

export type FileTab = ReturnType<typeof fileTab>;

export function snapshotTab({ editing, draft, position, ...tab }: FileTab): OpenFile {
  return { ...tab, editing: editing.current, file: draft.current, editor: position.current };
}

export function openTab(tabs: FileTab[], project: number, path: string, permanent = false) {
  const existing = tabs.find(tab => tab.project === project && tab.path === path);
  if (existing) return tabs.map(tab => tab === existing ?
    { ...tab, closed: false, preview: tab.preview && !permanent } : tab);
  const next = fileTab({ project, path, preview: !permanent });
  const slot = !permanent && tabs.find(t => t.project === project && t.preview && !t.editing.current && !t.draft.current);
  return slot ? tabs.map(t => t === slot ? next : t) : [...tabs, next];
}

export function closeTab(tabs: FileTab[], item: FileTab) {
  return item.pinned ? tabs.map(t => t === item ? fileTab({
    project: t.project, path: t.path, pinned: true, closed: true,
  }) : t) : tabs.filter(t => t !== item);
}

export function pinTab(tabs: FileTab[], item: FileTab) {
  return item.closed ? tabs.filter(t => t !== item)
    : tabs.map(t => t === item ? { ...t, pinned: !t.pinned, preview: false } : t);
}

// Only remember pinned paths. Draft contents stay in memory.
export function rememberedPins(project: number, root: string) {
  try {
    const names: unknown = JSON.parse(localStorage.getItem('twist.pins:' + root) ?? '[]');
    if (Array.isArray(names)) return [...new Set(names)].filter(path => typeof path === 'string')
      .map(path => fileTab({ project, path, closed: true, pinned: true }));
  } catch {}
  return [];
}

export function rememberPins(tabs: FileTab[], project: number, root: string) {
  try {
    const pins = tabs.filter(item => item.project === project && item.pinned).map(item => item.path);
    localStorage.setItem('twist.pins:' + root, JSON.stringify(pins));
  } catch {}
}

export function FileTabs({ tabs, path, sidebar, saving, open, pin, close, home }: {
  tabs: FileTab[]; path?: string; sidebar?: boolean; saving: boolean;
  open: (path: string, permanent?: boolean) => void; pin: (tab: FileTab) => void;
  close: (tab: FileTab) => void; home: () => void;
}) {
  const { t } = useLocale();
  const active = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [path, sidebar, tabs.find(tab => tab.path === path)?.pinned]);
  const visible = tabs.filter(tab => sidebar || !tab.closed).sort((a, b) => Number(b.pinned) - Number(a.pinned));
  if (!visible.length) return sidebar ? <p className="empty">{t('noOpenFiles')}</p> : null;
  return <div className={sidebar ? 'open-files' : 'open-files file-strip custom-scrollbar'} role="group" aria-label={t('openFiles')}>
    {!sidebar && <IconButton label={t('projects')} disabled={saving} onClick={home}><Folder size={15} /></IconButton>}
    {visible.map(tab => {
      const { path: name, pinned, preview, closed } = tab;
      const Icon = pinned ? PinOff : Pin;
      const dirty = !!tab.draft.current;
      const label = dirty ? name + ' · ' + t('unsavedChanges') : name;
      return <div key={name} ref={name === path ? active : undefined} data-selected={name === path} data-preview={preview}>
        <button type="button" title={label} aria-label={label} aria-pressed={name === path} disabled={saving}
          onClick={() => open(name)} onDoubleClick={() => open(name, true)}>
          <ChangeIcon name={name.split('/').pop()!} /><span className="truncate">{name.split('/').pop()}</span>
          {dirty && <span aria-hidden>*</span>}
        </button>
        <IconButton label={t(pinned ? 'unpinFile' : 'pinFile')} aria-pressed={pinned} disabled={saving} onClick={() => pin(tab)}>
          <Icon size={13} />
        </IconButton>
        {!closed && <IconButton label={t('close')} disabled={saving} onClick={() => close(tab)}><X size={14} /></IconButton>}
      </div>;
    })}
  </div>;
}
