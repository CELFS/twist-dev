import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { DirectoryItem } from '@twist/types';
import { Loading } from '@twist/ui';
import { HtmlPreview } from './html-preview';
import { ChangeIcon } from './change-icon';
import { useLiveRead } from './live';

export function FileTree({ path, ...tree }: {
  id: number; path: string; selected?: string; open: (path: string, permanent?: boolean) => void;
  expandedFolders: Set<string>; toggle: (path: string) => void; retry: number;
  setPending: React.Dispatch<React.SetStateAction<number>>;
}) {
  const { id, selected, open, expandedFolders, toggle, retry, setPending } = tree;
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
      if (!signal.aborted) { setEntries(next); setError(''); }
    } catch (err) {
      if (!signal.aborted) setError((err as Error).message);
    } finally {
      if (manual) setPending(n => n - 1);
    }
  });
  if (error) return <p className="error" role="alert">{t(error)}</p>;
  if (!entries) return <Loading label={t('loading')} compact />;
  if (!entries.length) return <p className="muted px-1 py-1">{t('emptyFolder')}</p>;
  return entries.map(item => {
    const full = path ? path + '/' + item.name : item.name;
    const label = <span className="truncate">{item.name}</span>;
    if (!item.directory) {
      const file = <button key={full} className="file-entry" title={full}
      aria-pressed={full === selected} onClick={() => open(full)} onDoubleClick={() => open(full, true)}>
      <ChangeIcon name={item.name} />{label}
      </button>;
      return /\.html?$/i.test(full) ? <div className="flex items-center" key={full}>
        {file}<HtmlPreview id={id} path={full} />
      </div> : file;
    }
    const expanded = expandedFolders.has(full);
    return <div key={full}>
      <button className="file-entry change-folder" aria-expanded={expanded} title={full} onClick={() => toggle(full)}>
        <ChevronDown size={13} aria-hidden />{label}
      </button>
      {expanded && <div className="change-children"><FileTree {...tree} path={full} /></div>}
    </div>;
  });
}
