import { useInfiniteQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { FileHistoryPage, HistorySelection } from '@twist/types';
import { Loading, Modal, Spinner } from '@twist/ui';
import { HistoryError, useHistoryMenu } from './git-history';

interface FileHistoryProps {
  id: number; path: string; version: string; disabled: boolean; open: (selection: HistorySelection) => void;
}

export function FileHistory(props: FileHistoryProps) {
  const { t } = useLocale();
  const title = t('fileHistory');
  return <Modal title={title} description={props.path} closeLabel={t('close')}
    trigger={<button type="button" className="icon-button" aria-label={title} title={title} disabled={props.disabled}>
      <History size={16} aria-hidden />
    </button>}>
    <FileLog {...props} />
  </Modal>;
}

function FileLog({ id, path, version, disabled, open }: FileHistoryProps) {
  const { t, i18n } = useLocale();
  const menu = useHistoryMenu(!disabled, open);
  const query = useInfiniteQuery({
    queryKey: ['fileHistory', id, version, path], initialPageParam: { path, before: '' },
    enabled: !disabled, retry: false, gcTime: 0, staleTime: Infinity, networkMode: 'always',
    queryFn: ({ signal, pageParam }) => workspaceRequest<FileHistoryPage>(routes.git, id,
      { action: 'viewFileHistory', version, ...pageParam }, signal),
    getNextPageParam: page => {
      const last = page.entries.at(-1);
      return page.more && last ? { path: last.file.old ?? last.file.path, before: last.oid } : undefined;
    },
  });
  const next = () => query.fetchNextPage({ cancelRefetch: false });
  return <div className="file-history custom-scrollbar">
    {menu.popup}
    {query.isPending && <Loading compact label={t('loading')} />}
    {query.isSuccess && !query.data.pages[0]?.entries.length && <p className="empty">{t('noCommits')}</p>}
    {query.data?.pages.map(page => page.entries.map(({ oid, subject, author, time, file, target }) => {
      const label = oid.slice(0, 8);
      const name = file.old ? file.old + ' → ' + file.path : file.path;
      const entry: HistorySelection = { kind: 'history', project: id, history: version, file: file.id, target,
        label, path: file.path, logPage: 'f' + oid };
      return <button key={oid} type="button" disabled={disabled} title={[subject, oid, name].join('\n')}
        {...menu.bind(entry, file)} onClick={() => open(entry)}>
        <span className="history-line">
          <span className="change-state" data-state={file.state}>{file.state}</span>
          <span className="truncate flex-1">{subject || label}</span><code>{label}</code>
        </span>
        <span className="muted block truncate">{author} · {new Date(time).toLocaleString(i18n.language)}</span>
        {(file.old || path !== file.path) && <span className="muted block truncate">{name}</span>}
      </button>;
    }))}
    {query.error && <HistoryError message={query.error.message} retry={() => query.isFetchNextPageError ? next() : query.refetch()} />}
    {query.hasNextPage && !query.error && <button className="action" disabled={disabled || query.isFetching} onClick={next}>
      {query.isFetchingNextPage && <Spinner size={14} />}{t('loadMoreCommits')}
    </button>}
  </div>;
}
