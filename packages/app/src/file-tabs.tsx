import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Circle, CopyX, Folder, FolderTree, GitGraph, History, LockKeyhole, Pin, PinOff, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { ChangeSide, OpenFile } from '@twist/types';
import { ActionMenu, IconButton } from '@twist/ui';
import type { useFileActions } from './file-actions';
import { useFileDrag } from './file-order';
import { ChangeIcon } from './change-icon';

export function fileTab({ project, path, preview = false, pinned = false, closed = false,
  editing = false, file, editor, order }: Pick<OpenFile, 'project' | 'path'> & Partial<OpenFile>) {
  return { project, path, order, preview: preview && !pinned && !editing && !file, pinned, closed, editing: { current: editing },
    draft: { current: file }, position: { current: editor } };
}

export type FileTab = ReturnType<typeof fileTab>;

// This is the only environment file eligible for an explicit, permission-checked read.
export const localEnvFile = '.env.local';

export function snapshotTab({ editing, draft, position, ...tab }: FileTab): OpenFile {
  if (tab.path === localEnvFile) return { ...tab, editing: false };
  return { ...tab, editing: editing.current, file: draft.current, editor: position.current };
}

export function openTab(tabs: FileTab[], project: number, path: string, permanent = false, edit = false) {
  const existing = tabs.find(tab => tab.project === project && tab.path === path);
  if (existing) return tabs.map(tab => tab === existing ?
    { ...tab, editing: edit ? { current: true } : tab.editing, closed: false, preview: tab.preview && !permanent && !edit && !tab.pinned } : tab);
  const next = fileTab({ project, path, preview: !permanent, editing: edit });
  const slot = next.preview && tabs.find(t => t.project === project && t.preview && !t.pinned && !t.editing.current && !t.draft.current);
  return slot ? tabs.map(t => t === slot ? { ...next, order: slot.order } : t) : [...tabs, next];
}

export function closeTab(tabs: FileTab[], item: FileTab) {
  return item.pinned ? tabs.map(t => t === item ? fileTab({
    project: t.project, path: t.path, pinned: true, closed: true, order: { pinned: t.order?.pinned },
  }) : t) : tabs.filter(t => t !== item);
}

type ClosedFile = Pick<FileTab, 'project' | 'path'>;

// Keep only paths, never drafts or editor models. Reopening always goes through the reader.
export function rememberTabs(old: ClosedFile[], project: number, targets: FileTab[]) {
  const recent = targets.filter(t => t.path !== localEnvFile).reverse().map(({ path }) => ({ project, path }));
  const seen = new Set(recent.map(t => t.path));
  return [
    ...recent, ...old.filter(t => t.project === project && !seen.has(t.path)),
  ].slice(0, 20).concat(old.filter(t => t.project !== project));
}

export function relocateTab(all: FileTab[], project: number, previous: string, path: string) {
  const from = all.find(t => t.project === project && t.path === previous);
  const existing = all.find(t => t.project === project && t.path === path);
  if (!from || existing?.draft.current || from.draft.current) return all;
  return all.filter(t => t !== existing).map(t => t === from ?
    { ...t, path, pinned: t.pinned || !!existing?.pinned } : t);
}

export function pinTab(tabs: FileTab[], item: FileTab) {
  const rank = 1 + Math.max(0, ...tabs.filter(t => t.project === item.project && t.pinned).map(t => t.order?.pinned ?? 0));
  return tabs.map(t => t === item ? { ...t, pinned: !t.pinned, preview: false, closed: false,
    order: { ...t.order, pinned: t.pinned ? undefined : rank } } : t);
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

type List = keyof NonNullable<OpenFile['order']>;
export function fileLists(tabs: FileTab[], setTabs: (change: (all: FileTab[]) => FileTab[]) => void) {
  function sorted(list: List) {
    return tabs.filter(t => list === 'pinned' ? t.pinned : !t.closed)
      .sort((a, b) => (a.order?.[list] ?? Infinity) - (b.order?.[list] ?? Infinity));
  }
  return {
    strip: sorted('strip'), opened: sorted('opened'), pinned: sorted('pinned'),
    reorder(list: List, next: FileTab[]) {
      const ranks = new Map(next.map((item, i) => [item, i + 1]));
      if (!next.every(item => tabs.includes(item))) return;
      setTabs(all => all.map(item => ranks.has(item) ? { ...item, order: { ...item.order, [list]: ranks.get(item) } } : item));
    },
  };
}

interface TabProps {
  group: string;
  back?: () => void; forward?: () => void;
  closeOthers: (item: FileTab) => void;
  locate: (item: FileTab) => void;
  reopen?: () => void;
  locations: ReturnType<typeof useFileActions>['locations'];
  lists: ReturnType<typeof fileLists>;
  closeUnpinned: (item: FileTab) => void;
  comparison?: { side?: ChangeSide; path: string; label: string; show?: () => void; close: () => void };
  graph?: { active: boolean; show: () => void; close: () => void };
  path?: string; sidebar?: boolean; saving: boolean;
  open: (path: string, permanent?: boolean) => void; pin: (tab: FileTab) => void;
  close: (tab: FileTab) => void; home: () => void;
}

export function FileTabs(props: TabProps) {
  const { lists, sidebar, reopen, saving } = props;
  const { t } = useLocale();
  const home = !props.path && !props.graph?.active && (!props.comparison || !!props.comparison.show);
  const focused = useRef<HTMLElement | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (sidebar || !strip.current || props.saving) return;
    if (focused.current && (!focused.current.isConnected || focused.current.matches(':disabled'))) {
      focused.current = null;
      if (document.activeElement === document.body || document.activeElement?.matches(':disabled'))
        strip.current.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
  });
  if (!sidebar) return <div className="file-strip" ref={strip} role="group" aria-label={t('openFiles')}
    onFocus={event => { focused.current = event.target; }}>
    <button type="button" disabled={props.saving} className="project-tab" onClick={props.home}
      aria-pressed={home} title={t('projectList')} aria-label={t('projectList')}>
      <Folder size={15} aria-hidden /><span className="truncate">{t('projectList')}</span>
    </button>
    <IconButton label={t('navigateBack')} disabled={!props.back || props.saving} onClick={props.back}><ArrowLeft size={14} /></IconButton>
    <IconButton label={t('navigateForward')} disabled={!props.forward || props.saving} onClick={props.forward}><ArrowRight size={14} /></IconButton>
    {(reopen || !!lists.strip.length || props.graph || props.comparison) && <FileGroup key={props.group} {...props} list="strip" />}
  </div>;
  return <>
    {reopen && <button type="button" className="action" disabled={saving} onClick={reopen}>
      <History size={14} />{t('reopenFile')}
    </button>}
    {!lists.pinned.length && !lists.opened.length && <p className="empty">{t('noOpenFiles')}</p>}
    {!!lists.pinned.length && <FileGroup {...props} list="pinned" />}
    {!!lists.opened.length && <FileGroup {...props} list="opened" />}
  </>;
}

function FileGroup({ lists, list, path, graph, comparison, sidebar, saving, open, pin, close, closeUnpinned, closeOthers, reopen, locate, locations }: TabProps & { list: List }) {
  const { t } = useLocale();
  const visible = lists[list];
  const [menu, show] = useState<{ path: string; left: number; top: number; target: HTMLElement }>();
  const item = menu && visible.find(tab => tab.path === menu.path);
  const drag = useFileDrag(visible, !sidebar, saving, next => lists.reorder(list, next));
  const active = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const item = active.current;
    if (!item) return;
    if (sidebar) return item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const container = item.parentElement!;
    function reveal() {
      const bounds = container.getBoundingClientRect();
      const rect = item!.getBoundingClientRect();
      if (rect.left < bounds.left) container.scrollLeft += rect.left - bounds.left;
      else if (rect.right > bounds.right) container.scrollLeft += rect.right - bounds.right;
    }
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(container);
    return () => resize.disconnect();
  }, [path, sidebar, comparison?.path, comparison?.label, !!comparison?.show, graph?.active, list, visible.length]);
  const marker = comparison?.side === 'changes' ? t('unstagedChanges') :
    comparison?.side === 'staged' ? t('stagedChanges') : undefined;
  const source = comparison && [t('readOnly'), comparison.path, marker ?? comparison.label].join(' · ');
  if (!visible.length && !graph && !comparison && !reopen) return null;
  const heading = t(list === 'pinned' ? 'pinnedFiles' : 'openFiles');
  function closeButton(onClick: () => void) {
    return <button type="button" className="icon-button" aria-label={t('close')} title="" disabled={saving} onClick={onClick}>
      <X size={14} aria-hidden />
    </button>;
  }
  return <div {...drag.zone} className={sidebar ? 'open-files' : 'open-files file-content-tabs custom-scrollbar'} role="group" aria-label={heading}>
    {sidebar && <h3>{heading}</h3>}
    {menu && item && !saving && <ActionMenu context={{ dismiss: () => show(undefined), target: menu.target }}
      trigger={<span aria-hidden style={{ position: 'fixed', left: menu.left, top: menu.top, pointerEvents: 'none' }} />}
      items={[
        { label: t(item.pinned ? 'unpinFile' : 'pinFile'), icon: item.pinned ? <PinOff size={14} /> : <Pin size={14} />, run: () => pin(item) },
        { label: t('locateFile'), icon: <FolderTree size={14} />, run: () => locate(item) },
        ...locations(item.path),
        { label: t('closeOtherFiles'), icon: <CopyX size={14} />, run: () => closeOthers(item) },
        ...(reopen ? [{ label: t('reopenFile'), icon: <History size={14} />, run: reopen }] : []),
        { label: t('closeUnpinnedFiles'), icon: <CopyX size={14} />, run: () => closeUnpinned(item) },
      ]} />}
    {!sidebar && reopen && <IconButton label={t('reopenFile')} disabled={saving} onClick={reopen}><History size={15} /></IconButton>}
    {comparison && <div ref={comparison.show ? undefined : active} data-selected={!comparison.show} className="diff-tab" aria-current={comparison.show ? undefined : 'page'}
      role="group" title={source} aria-label={source}>
      <button type="button" disabled={saving} aria-label={source} aria-pressed={!comparison.show} onClick={comparison.show}>
        <LockKeyhole size={13} aria-hidden /><span className="truncate">{comparison.path.split('/').pop()}</span>
        {marker && !comparison.show ? <Circle size={10} fill={comparison.side === 'staged' ? 'currentColor' : 'none'} aria-hidden /> :
          <span className="shrink-0">{comparison.label}</span>}
      </button>
      {closeButton(comparison.close)}
    </div>}
    {!sidebar && graph && <div ref={graph.active ? active : undefined} data-selected={graph.active}>
      <button type="button" aria-pressed={graph.active} onClick={graph.show} disabled={saving}>
        <GitGraph size={14} />{t('commitGraph')}
      </button>
      {closeButton(graph.close)}
    </div>}
    {visible.map(tab => {
      const { path: name, pinned, preview, closed } = tab;
      const dirty = !!tab.draft.current;
      const label = dirty ? name + ' · ' + t('unsavedChanges') : name;
      return <div key={name} ref={name === path && (list !== 'opened' || !pinned) ? active : undefined}
        data-file={name} data-selected={name === path} data-preview={preview}
        data-drop={drag.edge?.path === name ? drag.edge.after ? 'after' : 'before' : undefined}
        onMouseDown={event => {
          if (!sidebar && event.button === 1) event.preventDefault();
        }}
        onAuxClick={event => {
          if (sidebar || event.button !== 1) return;
          event.preventDefault();
          event.stopPropagation();
          if (!saving) close(tab);
        }}
        onContextMenu={event => {
          event.preventDefault();
          const target = event.currentTarget.querySelector('button')!;
          const box = target.getBoundingClientRect();
          if (!saving) show({ path: name, target, left: event.clientX || box.left, top: event.clientY || box.bottom });
        }}>
        <button type="button" {...drag.handle(name)} title={label} aria-label={label} aria-pressed={name === path} disabled={saving}
          aria-haspopup="menu" onKeyDown={event => {
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
            event.preventDefault();
            const target = event.currentTarget;
            const box = target.getBoundingClientRect();
            show({ path: name, target, left: box.left, top: box.bottom });
          }}
          onClick={() => open(name)} onDoubleClick={() => open(name, true)}>
          <ChangeIcon name={name.split('/').pop()!} /><span className="truncate">{name.split('/').pop()}</span>
          {dirty && <span aria-hidden>*</span>}
          {pinned && <Pin size={13} fill="currentColor" aria-label={t('pinnedFiles')} />}
        </button>
        {!closed && closeButton(() => close(tab))}
      </div>;
    })}
  </div>;
}
