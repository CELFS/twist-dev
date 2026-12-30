import { terminalFileDrag } from './terminal-drop';
import { Disclosure } from './disclosure';
import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { DirectoryItem } from '@twist/types';
import { Loading } from '@twist/ui';
import { HtmlPreview } from './html-preview';
import { ChangeIcon } from './change-icon';
import { menuKey } from './context-menu';
import type { useFileActions } from './file-actions';
import { useLiveRead } from './live';

export interface FileTarget {
  path: string; row: React.RefObject<HTMLButtonElement | null>; preserve?: boolean;
  project?: number;
}

export function revealRow(item: HTMLButtonElement) {
  const pane = item.closest('.pane-content');
  if (!pane) return;
  const bounds = pane.getBoundingClientRect();
  const top = pane.querySelector('.source-picker')?.getBoundingClientRect().bottom ?? bounds.top;
  const rect = item.getBoundingClientRect();
  if (rect.top < top) pane.scrollTop += rect.top - top;
  else if (rect.bottom > bounds.bottom) pane.scrollTop += rect.bottom - bounds.bottom;
}

export function FileTree({ path, ...tree }: {
  menu: ReturnType<typeof useFileActions>['menu'];
  id: number; path: string; target?: FileTarget; open: (path: string, permanent?: boolean) => void;
  expandedFolders: Set<string>; toggle: (path: string, expandOnly?: boolean) => void; retry: number;
  setPending: React.Dispatch<React.SetStateAction<number>>;
}) {
  const { id, target, open, expandedFolders, toggle, retry, setPending } = tree;
  const selected = target?.path;
  const separator = selected?.indexOf('/', path ? path.length + 1 : 0) ?? -1;
  const folder = separator < 0 ? undefined : selected?.slice(0, separator);
  const directory = useRef<HTMLButtonElement>(null);
  const handled = useRef<typeof target>(undefined);
  const { t } = useLocale();
  const [entries, setEntries] = useState<DirectoryItem[]>();
  const [error, setError] = useState('');
  const lastRetry = useRef(retry);
  useLiveRead(id, JSON.stringify([path, retry]), async signal => {
    const manual = lastRetry.current !== retry;
    lastRetry.current = retry;
    if (manual) setPending(n => n + 1);
    try {
      const next = await workspaceRequest<DirectoryItem[]>(routes.files, id, { action: 'list', path }, signal);
      if (!signal.aborted) {
        setEntries(old => old?.length === next.length && old.every((entry, i) =>
          entry.name === next[i]!.name && entry.directory === next[i]!.directory) ? old : next);
        setError('');
      }
    } catch (err) {
      if (!signal.aborted) setError((err as Error).message);
    } finally {
      if (manual) setPending(n => n - 1);
    }
  });
  // Only advance through entries returned by this directory. Polls must not undo a manual collapse.
  useLayoutEffect(() => {
    if (!target || target.preserve || handled.current === target) return;
    if (folder) {
      if (!directory.current) return;
      if (!expandedFolders.has(folder)) toggle(folder, true);
    } else {
      if (!target.row.current) return;
      revealRow(target.row.current);
    }
    handled.current = target;
  }, [target, entries, error]);
  if (error) return <p className="error" role="alert">{t(error)}</p>;
  if (!entries) return <Loading label={t('loading')} compact />;
  if (!entries.length) return <p className="muted px-1 py-1">{t('emptyFolder')}</p>;
  return entries.map(item => {
    const full = path ? path + '/' + item.name : item.name;
    const menu = {
      ...terminalFileDrag(id, full),
      onContextMenu: (event: React.MouseEvent) => tree.menu(event, full, item.directory),
      onKeyDown: (event: React.KeyboardEvent) => {
        if (menuKey(event)) tree.menu(event, full, item.directory);
      },
    };
    const label = <span className="truncate">{item.name}</span>;
    if (!item.directory) {
      const file = <button {...menu} key={full} className="file-entry" title={full} ref={full === selected ? target?.row : undefined}
      aria-pressed={full === selected} onClick={() => open(full)} onDoubleClick={() => open(full, true)}>
      <ChangeIcon name={item.name} />{label}
      </button>;
      return /\.html?$/i.test(full) ? <div className="flex items-center" key={full}>
        {file}<HtmlPreview id={id} path={full} />
      </div> : file;
    }
    const expanded = expandedFolders.has(full);
    const ancestor = full === folder;
    return <div key={full}>
      <button {...menu} className="file-entry change-folder" aria-expanded={expanded} title={full}
        ref={ancestor ? directory : full === selected ? target?.row : undefined} onClick={() => toggle(full)}>
        <ChevronDown size={13} aria-hidden />{label}
      </button>
      <Disclosure open={expanded}><div className="change-children"><FileTree {...tree} target={ancestor ? target : undefined} path={full} /></div></Disclosure>
    </div>;
  });
}
