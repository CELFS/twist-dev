import { Folder, GitBranch, Trash2, TriangleAlert, Undo2 } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Change } from '@twist/types';
import { Modal } from '@twist/ui';
import { ChangeIcon } from './change-icon';

export function DiscardDialog({ files, project, branch, error, dismiss, confirm }: {
  files: Change[]; project: string; branch: string; error?: string; dismiss: () => void; confirm: () => void;
}) {
  const { t } = useLocale();
  const added = files.filter(file => file.trash);
  const tracked = files.filter(file => file.restorable);
  const recycle = added[0]?.trash === 'recycle';
  const move = t(recycle ? 'moveToRecycleBin' : 'moveToTrash');
  const mixed = added.length > 0 && tracked.length > 0;
  const single = files.length === 1;
  const title = added.length && !mixed
    ? t(single ? 'trashOneTitle' : 'trashManyTitle', { count: files.length })
    : t(single ? 'restoreOneTitle' : 'restoreManyTitle', { count: files.length });
  const description = !added.length ? t('restoreFileHint')
    : mixed ? t(recycle ? 'discardMixedRecycle' : 'discardMixedTrash')
    : single ? t(recycle ? 'recoverOneRecycleBin' : 'recoverOneTrash')
    : t(recycle ? 'recoverRecycleBin' : 'recoverTrash');
  const Icon = tracked.length ? Undo2 : Trash2;

  function list(items: Change[]) {
    return <ul>{items.map(({ id, path }) => {
      const name = path.split('/').at(-1)!;
      return <li key={id} title={path}>
        <ChangeIcon name={name} />
        <div>
          <span>{name}</span>
          {name !== path && <small className="muted">{path.slice(0, -name.length - 1)}</small>}
        </div>
      </li>;
    })}</ul>;
  }

  return <Modal title={title} description={description} closeLabel={t('close')} onDismiss={dismiss}>
    <TriangleAlert className="discard-warning" size={44} aria-hidden />
    <div className="discard-files custom-scrollbar" data-single={single}>
      {mixed && <h3><Undo2 size={15} aria-hidden />{t('restoreTracked')}<span>{tracked.length}</span></h3>}
      {tracked.length > 0 && list(tracked)}
      {mixed && <h3><Trash2 size={15} aria-hidden />{move}<span>{added.length}</span></h3>}
      {added.length > 0 && list(added)}
    </div>
    <div className="discard-location muted">
      <span><Folder size={14} aria-hidden />{project}</span>
      <span><GitBranch size={14} aria-hidden />{branch}</span>
    </div>
    {error !== undefined && <p className="error mb-3 text-sm">{error}</p>}
    <div className="discard-actions">
      <button type="button" className="action" autoFocus onClick={dismiss}>{t('cancel')}</button>
      <button type="button" className="action error" disabled={error !== undefined} onClick={confirm}>
        <Icon size={15} aria-hidden />{tracked.length ? t('discardChanges') : move}
      </button>
    </div>
  </Modal>;
}
