import { createContext, useContext, useLayoutEffect, useState } from 'react';
import {
  ArrowUp, ArrowDown, CircleAlert, FoldVertical, Clipboard, ClipboardPaste, Copy, CopyX, Eraser, FileDiff, FilePlus2, Files, FileSymlink, Folder, FolderInput, FolderSearch,
  FolderTree, GitBranch, GitCompare, GitGraph, GitMerge, History, Link, ListFilter, Pencil, Pin, PinOff, Scan, Search, Settings, Terminal, TextCursorInput, Trash2, X,
} from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { commandHint, contextCommands, routes, type CommandContext } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { HistorySelection, Project } from '@twist/types';
import { ActionMenu } from '@twist/ui';
import { writeClipboard } from './copy-gesture';
import type { Notify } from './project-notices';

const icons = {
  copyFullHash: Copy, copyShortHash: Copy, copySubject: TextCursorInput, copyCommitLine: Clipboard,
  graphLocateTip: Scan, graphFilterBranch: ListFilter, graphCompareCurrent: GitCompare, graphCompareUpstream: GitCompare,
  switchBranch: GitBranch, jumpWorktree: FileSymlink, graphCreateFrom: GitBranch, graphMergeIntoCurrent: GitMerge, copyBranchName: Copy,
  renameBranch: Pencil, deleteBranch: Trash2,
  newFile: FilePlus2, renameFile: Pencil, moveFile: FolderInput, copyFile: Copy, pinFile: Pin, unpinFile: PinOff,
  locateFile: FolderTree, closeOtherFiles: CopyX, reopenFile: History, closeUnpinnedFiles: CopyX,
  files: Files, git: GitBranch, projectTerminal: Terminal, commitGraph: GitGraph, projectSettings: Settings,
  copyName: Copy, copyEntryName: TextCursorInput, copyRelativePath: Link, copyAbsolutePath: Clipboard,
  openFolder: Folder, showInFinder: FolderSearch, contextOpenDiff: FileDiff, contextOpenFile: FileSymlink,
  contextCopy: Copy, contextPaste: ClipboardPaste, editorSelectAll: Scan, searchOutput: Search,
  previousCommand: ArrowUp, nextCommand: ArrowDown, failedCommand: CircleAlert,
  selectCommandOutput: Scan, copyCommandOutput: Copy, foldCommandOutput: FoldVertical,
  clearScreen: Eraser, close: X,
};

type MenuContext = Exclude<CommandContext, 'editor' | 'text'>;
type Actions = Partial<Record<(typeof contextCommands)[MenuContext][number], (() => void) | false>>;
const clipboardCommands = new Set<keyof Actions>([
  'copyCommandOutput', 'copyEntryName', 'copyRelativePath', 'copyAbsolutePath', 'copyName', 'contextCopy',
  'copyFullHash', 'copyShortHash', 'copySubject', 'copyCommitLine', 'copyBranchName',
]);
type Anchor = { target: HTMLElement; left: number; top: number };
export function menuKey(event: React.KeyboardEvent) {
  return !event.nativeEvent.isComposing && event.keyCode !== 229 &&
    (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'));
}

export function menuAnchor(event: React.MouseEvent | React.KeyboardEvent, target: HTMLElement): Anchor {
  const box = target.getBoundingClientRect();
  if ('clientX' in event && (event.clientX || event.clientY)) return { target, left: event.clientX, top: event.clientY };
  return { target, left: box.left, top: box.bottom };
}

export function useContextMenu<T>(context: MenuContext) {
  const { t } = useLocale();
  const [menu, show] = useState<Anchor & { value: T }>();
  useLayoutEffect(() => {
    if (menu && !menu.target.isConnected) show(undefined);
  });
  function invoke(event: React.MouseEvent | React.KeyboardEvent, value: T, target = event.currentTarget as HTMLElement) {
    event.preventDefault();
    event.stopPropagation();
    const button = event.target instanceof Element && event.target.closest<HTMLButtonElement>('button:enabled');
    const anchor = button || target.querySelector<HTMLButtonElement>('button:enabled') || target;
    show({ ...menuAnchor(event, anchor), value });
  }
  function bind(value: T) {
    return {
      onContextMenu: (event: React.MouseEvent) => {
        if (event.currentTarget.contains(event.target as Node)) invoke(event, value);
      },
      onKeyDown: (event: React.KeyboardEvent) => { if (menuKey(event) && event.currentTarget.contains(event.target as Node)) invoke(event, value); },
    };
  }
  function popup(build: (value: T) => Actions, labels?: Partial<Record<keyof Actions, string>>) {
    if (!menu) return null;
    const actions = build(menu.value);
    const mac = navigator.platform.startsWith('Mac');
    const items = contextCommands[context].flatMap(id => {
      const run = actions[id];
      if (run === undefined) return [];
      const Icon = icons[id];
      return [{ label: labels?.[id] ?? t(id), icon: <Icon size={14} />, hint: commandHint(context, id, mac),
        immediate: clipboardCommands.has(id), disabled: !run, run: () => { if (run) run(); } }];
    });
    if (!items.length) return null;
    return <ActionMenu context={{ dismiss: () => show(undefined), target: menu.target }}
      trigger={<span aria-hidden style={{ position: 'fixed', left: menu.left, top: menu.top, pointerEvents: 'none' }} />}
      items={items} />;
  }
  return { bind, invoke, popup, value: menu?.value, dismiss: () => show(undefined) };
}

export const CommandWorkspace = createContext<{
  projects: Project[]; notify: Notify;
  openHistory: (selection: HistorySelection) => void;
  locateCommit: (id: number, version: string, oid: string, graphRange?: boolean) => void;
} | null>(null);

export async function copyText(text: string, notify: Notify, project?: number) {
  if (!text) return;
  try {
    await writeClipboard(text);
    notify('fileCopied', '', project);
  } catch { notify('copyFailed', '', project); }
}

export function locationActions(project: Project | undefined, path: string, notify: Notify, reveal = true) {
  if (!project || !path || /(^|\/)\./.test(path)) return {};
  const { id, path: root } = project;
  return {
    copyEntryName: () => copyText(path.split('/').at(-1)!, notify, id),
    copyRelativePath: () => copyText(path, notify, id),
    copyAbsolutePath: () => copyText(root.replace(/\/$/, '') + '/' + path, notify, id),
    showInFinder: reveal && project.state !== 'missing' && !project.gitBusy && (() => {
      workspaceRequest(routes.files, id, { action: 'reveal', path }).catch(err => notify(err.message, path, id));
    }),
  };
}

export function useLocations() {
  const workspace = useContext(CommandWorkspace)!;
  return (id: number, path: string, reveal = true) =>
    locationActions(workspace.projects.find(p => p.id === id), path, workspace.notify, reveal);
}
