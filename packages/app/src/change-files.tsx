import { Disclosure } from './disclosure';
import { InlineTip } from './inline-tip';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, GitMerge, FileSymlink, FolderTree, List, Minus, Plus, Undo2 } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Change, ChangeSide, GitAction, HistoryFile } from '@twist/types';
import { IconButton } from '@twist/ui';
import { useContextMenu, useLocations } from './context-menu';
import { ChangeIcon } from './change-icon';
import { ChangePathTip } from './change-path-tip';

export function ChangeViewButton({ tree, setTree }: { tree: boolean; setTree: (tree: boolean) => void }) {
  const { t } = useLocale();
  return <IconButton label={t(tree ? 'showChangeList' : 'showChangeTree')} onClick={() => setTree(!tree)}>
    {tree ? <List size={15} /> : <FolderTree size={15} />}
  </IconButton>;
}

interface Directory<T> {
  path: string;
  member?: string;
  directories: Map<string, Directory<T>>;
  files: T[];
}

const names = new Intl.Collator(undefined, { numeric: true });

export function organize<T extends Change | HistoryFile>(files: T[], tree: boolean, staged = false) {
  const root: Directory<T> = { path: '', directories: new Map(), files: [] };
  for (const file of [...files].sort((a, b) => names.compare(a.path, b.path))) {
    let dir = root;
    const folders = tree ? file.path.split('/').slice(0, -1) : [];
    for (const name of folders) {
      let next = dir.directories.get(name);
      if (!next) {
        next = { path: dir.path ? dir.path + '/' + name : name, directories: new Map(), files: [] };
        dir.directories.set(name, next);
      }
      dir = next;
      if ('xy' in file && (staged ? file.unstage : file.version) && !file.old) dir.member ??= file.id;
    }
    dir.files.push(file);
  }
  return root;
}

export interface FolderState { closed: Set<string>; setClosed: (paths: Set<string>) => void }

export function DirectoryRows<T>({ dir, row, action, folders }: {
  dir: Directory<T>; row: (file: T) => ReactNode; action?: (dir: Directory<T>) => ReactNode; folders?: FolderState;
}) {
  const [local, update] = useState<Set<string>>(() => new Set());
  const { closed, setClosed } = folders ?? { closed: local, setClosed: update };
  return <>
    {[...dir.directories.values()].map(child => {
      while (!child.files.length && child.directories.size === 1) child = child.directories.values().next().value!;
      const path = child.path;
      const expanded = !closed.has(path);
      return <div key={path}>
        <div className="change-row">
          <button className="file-entry change-folder" aria-expanded={expanded} title={path} onClick={() => {
            const next = new Set(closed);
            if (expanded) next.add(path);
            else next.delete(path);
            setClosed(next);
          }}>
            <ChevronDown size={13} aria-hidden /><span className="truncate">{path.slice(dir.path ? dir.path.length + 1 : 0)}</span>
          </button>
          {action?.(child)}
        </div>
        <Disclosure open={expanded}><div className="change-children"><DirectoryRows dir={child} row={row} action={action} folders={folders} /></div></Disclosure>
      </div>;
    })}
    {dir.files.map(row)}
  </>;
}

export function readableChange(file: Change) {
  return !file.blocked && !['D.', 'DD'].includes(file.xy) && (file.conflict || !file.xy.endsWith('D'));
}

export interface ChangeActions {
  resolve?: (file: Change) => void;
  tree: boolean;
  pending?: GitAction;
  disabled: boolean;
  editingPaths?: string[];
  openFile: (path: string) => void;
  restore: (file?: Change) => void;
  run: (action: GitAction) => void;
}

export type FileActions = Omit<ChangeActions, 'tree' | 'openFile'>;

export function ChangeButtons({ file, side, disabled, editingPaths, run, restore, pending }: FileActions & {
  file: Change; side: ChangeSide;
}) {
  const { t } = useLocale();
  const { id, path } = file;
  const version = side === 'staged' ? file.unstage : file.version;
  const editing = editingPaths?.includes(path);
  const stage = side === 'changes';
  const Icon = stage ? Plus : Minus;
  return <>
    {stage && (file.restorable || file.trash) && version &&
      <IconButton label={t(editing ? 'saveBeforeRestore' : file.trash === 'trash' ? 'moveToTrash'
        : file.trash === 'recycle' ? 'moveToRecycleBin' : 'restoreFile')} disabled={disabled || editing}
        loading={pending?.action === 'restoreFile' && pending.file === id}
        onClick={() => restore(file)}><Undo2 size={15} /></IconButton>}
    {version && !file.conflict &&
      <IconButton label={t(stage ? 'stageFile' : 'unstageFile', { path })} disabled={disabled}
        loading={pending?.action === (stage ? 'stageFile' : 'unstageFile') && pending.file === id}
        onClick={() => run({ action: stage ? 'stageFile' : 'unstageFile', side, file: id, version })}>
        <Icon size={15} />
      </IconButton>}
  </>;
}

export function counterpart(files: Change[], file: Change, side: ChangeSide) {
  if (!file.partial || side === 'conflict') return;
  const opposite = side === 'changes' ? 'staged' : 'changes';
  const candidates = files.filter(f => f[opposite] && (f.path === file.path || f.old === file.path || f.path === file.old));
  const match = candidates.find(f => f.path === file.path) ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (match && !match.blocked) return { side: opposite as ChangeSide, path: match.path };
}

export function ChangeFiles({ project, resolve, files, all, jump, readOnly, tree, side, selected, disabled, editingPaths, open, openFile, restore, run, pending, version }: ChangeActions & {
  all: Change[]; jump: (side: ChangeSide, path: string) => void;
  project: number; readOnly?: boolean; files: Change[]; side: ChangeSide; selected?: string; open: (path: string) => void; version: string;
}) {
  const { t } = useLocale();
  const target = useRef<HTMLButtonElement>(null);
  const reveal = useRef(false);
  const [closed, setClosed] = useState(new Set<string>());
  useLayoutEffect(() => {
    reveal.current = !!selected;
    if (!selected) return;
    setClosed(previous => {
      const next = new Set([...previous].filter(folder => !selected.startsWith(folder + '/')));
      return next.size === previous.size ? previous : next;
    });
  }, [selected, tree]);
  useLayoutEffect(() => {
    if (!reveal.current || !target.current || target.current.closest('[inert]')) return;
    const button = target.current;
    reveal.current = false;
    const scroll = () => button.scrollIntoView({ block: 'nearest' });
    scroll();
    const pane = button.closest('.git-changes');
    const finish = (event: Event) => {
      if (event.target instanceof Element && event.target.contains(button)) scroll();
    };
    pane?.addEventListener('transitionend', finish);
    return () => pane?.removeEventListener('transitionend', finish);
  }, [selected, tree, closed]);
  const menu = useContextMenu<string>('changes');
  const locations = useLocations();
  const dir = useMemo(() => organize(files, tree, side === 'staged'), [files, tree, side]);
  const stage = side === 'changes';
  const Icon = stage ? Plus : Minus;
  function directoryAction({ path, member }: Directory<Change>) {
    if (readOnly || side === 'conflict') return null;
    const action = stage ? 'stageDirectory' : 'unstageDirectory';
    const depth = String(path.split('/').length);
    return <div className="change-actions">
      <IconButton label={t(stage ? 'stageFile' : 'unstageFile', { path: path + '/' })} disabled={disabled || !member}
        loading={pending?.action === action && pending.file === member && pending.depth === depth}
        onClick={() => member && run({ action, side, file: member, depth, version })}>
        <Icon size={15} />
      </IconButton>
    </div>;
  }
  function row(file: Change) {
    const { id, path, xy } = file;
    const version = stage ? file.version : file.unstage;
    const name = path.split('/').at(-1)!;
    const state = file.conflict ? xy : xy[stage ? 1 : 0];
    const untracked = stage && !file.conflict && xy === '.?';
    const readable = readableChange(file);
    const other = counterpart(all, file, side);
    const hint = other ? t(stage ? 'viewStagedSide' : 'viewWorkingSide') : t('partialIndex');
    return <div className="change-row change-file" key={id}>
      <ChangePathTip path={path} old={file.old}>
      <button className="file-entry" {...menu.bind(id)} ref={selected === path ? target : undefined}
        disabled={file.blocked} aria-pressed={selected === path} onClick={() => open(path)}>
        <ChangeIcon name={name} />
        <span className="truncate">{file.old ? file.old + ' → ' + path : name}</span>
        {file.blocked && <small className="muted">{t('readOnly')}</small>}
        {!tree && path !== name && <small className="truncate muted">{path.slice(0, -name.length - 1)}</small>}
      </button></ChangePathTip>
      {resolve && file.conflict && !readOnly && !file.blocked &&
          <IconButton label={t('resolveConflict') + ' · ' + path} disabled={disabled} onClick={() => resolve(file)}>
            <GitMerge size={15} />
          </IconButton>}
      <div className="change-actions">
        {readable && <IconButton label={t('openChangedFile', { path })} onClick={() => openFile(path)}>
          <FileSymlink size={14} />
        </IconButton>}
        <ChangeButtons file={file} side={side} disabled={disabled} editingPaths={editingPaths}
          run={run} restore={restore} pending={pending} />
      </div>
      {file.partial && <InlineTip label={hint}>
        <button type="button" className="partial-state truncate muted" disabled={disabled || !other}
          aria-label={hint} onClick={() => other && jump(other.side, other.path)}>{t('partialShort')}</button>
      </InlineTip>}
      <b className="change-state" data-state={state} title={untracked && !file.trash ? t('restoreUntracked') : !version ? t('readOnly') : undefined}>
        {untracked ? 'U' : state}
      </b>
    </div>;
  }
  return <>
    {menu.popup(id => {
      const file = files.find(item => item.id === id);
      if (!file) return {};
      const { path, blocked } = file;
      const readable = !disabled && readableChange(file);
      return {
        contextOpenDiff: !disabled && !blocked && (() => open(path)),
        contextOpenFile: readable && (() => openFile(path)),
        ...(!blocked && locations(project, path, readable)),
      };
    })}
    <DirectoryRows dir={dir} row={row} action={directoryAction} folders={{ closed, setClosed }} />
  </>;
}
