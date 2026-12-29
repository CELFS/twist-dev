import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Archive, ArchiveRestore, ChevronDown, Ellipsis, FilePenLine, Image, Pencil, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { ActionMenu, IconButton } from '@twist/ui';
import { useLocale } from '@twist/i18n';
import type { Note, NoteIndex } from '@twist/types';
import { notes } from './notebook';
import { Screenshot } from './note-blocks';
import { RecordCopy } from './record-copy';
import { isTask } from './record-draft';
import type { Picked } from './record-export';

export function RecordCard({ row, owner, open, active, disabled, picking, chosen, select, edit, details, archive, remove, toggle }: {
  row: NoteIndex; owner?: string; active: boolean; open: () => void; disabled: boolean; picking: boolean; chosen: Picked; select: (next: Picked) => void;
  edit: () => void; details: () => void; archive: () => void; remove: () => void; toggle: (i: number) => void;
}) {
  const { t, i18n } = useLocale();
  const [expanded, expand] = useState(false);
  const [removing, confirm] = useState<number>();
  const { id, project, revision } = row;
  const current = useQuery({ queryKey: ['record', project, id, revision, expanded], enabled: expanded, gcTime: 0, retry: false,
    queryFn: ({ signal }) => notes<Note>({ action: 'read', project, id }, signal) });
  const full = expanded && current.data?.revision === revision ? current.data : undefined;
  const blocks = full?.blocks ?? row.preview;
  const expandable = !row.preview || row.preview.length > 4 ||
    row.preview.some(b => b.kind === 'image' || b.value.length > 48 || b.value.split('\n').length > 3);
  const picked = chosen.get(id)?.revision === revision ? chosen.get(id) : undefined;
  const restricted = row.kind === 'private';
  const sameDay = row.createdAt && row.updatedAt && new Date(row.createdAt).toDateString() === new Date(row.updatedAt).toDateString();
  const time = (at: number) => new Date(at).toLocaleString(i18n.language, {
    ...(!sameDay && { month: 'numeric', day: 'numeric' }), hour: '2-digit', minute: '2-digit',
  });
  function choose(block?: number) {
    const next = new Map(chosen);
    if (block === undefined) {
      if (picked && !picked.blocks) next.delete(id);
      else next.set(id, { project, revision });
    } else {
      const indices = new Set(picked ? picked.blocks ?? blocks?.map((_, i) => i) : []);
      if (indices.has(block)) indices.delete(block);
      else indices.add(block);
      if (indices.size) next.set(id, { project, revision, blocks: [...indices] });
      else next.delete(id);
    }
    select(next);
  }
  const readable = !picking && !row.archived && !disabled;
  return <article className="record-card" data-current={active || undefined} data-readable={readable || undefined}>
    <div className="record-bar muted">
      {picking && !restricted && <input type="checkbox" aria-label={t('recordAll')} checked={!!picked && !picked.blocks}
        aria-checked={picked?.blocks ? 'mixed' : !!picked} disabled={disabled} onChange={() => choose()} />}
      {row.kind === 'todo' && !picking && <input type="checkbox" aria-label={t('todoDone')} checked={row.done}
        disabled={disabled || row.archived} onChange={() => toggle(-1)} />}
      <span>{t(row.kind)}</span>
      {owner && <span className="record-owner truncate" title={owner}>{owner}</span>}
      <small className="truncate">{row.createdAt ? <time title={t('recordCreated') + ' · ' + new Date(row.createdAt).toLocaleString(i18n.language)}>
        {time(row.createdAt)}</time> : row.day}
        {row.updatedAt && row.updatedAt !== row.createdAt && <time title={new Date(row.updatedAt).toLocaleString(i18n.language)}>
          {' · ' + t('recordUpdated') + ' ' + time(row.updatedAt)}</time>}</small>
      {!picking && (removing === revision ? <div className="record-bar"
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); confirm(undefined); } }}>
        <button type="button" className="action" autoFocus onClick={() => confirm(undefined)}>{t('cancel')}</button>
        <button type="button" className="action error" disabled={disabled} onClick={() => {
          confirm(undefined);
          remove();
        }}><Trash2 size={13} />{t('noteRemove')}</button>
      </div> : <>
        {!row.archived && <IconButton className="icon-button record-open" label={t('recordOpen')} disabled={disabled} onClick={open}><SquareArrowOutUpRight size={13} /></IconButton>}
        {!row.archived && <IconButton label={t('recordInline')} disabled={disabled} onClick={edit}><Pencil size={13} /></IconButton>}
        <ActionMenu trigger={<IconButton disabled={disabled} label={t('recordActions')}><Ellipsis size={16} /></IconButton>}
          items={[...(!row.archived ? [
            { label: t('recordDetails'), icon: <FilePenLine size={14} />, run: details },
          ] : []), { label: t(row.archived ? 'recordRestore' : 'recordArchive'),
            icon: row.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />, run: archive },
          { label: t('noteRemove'), icon: <Trash2 size={14} />, run: () => confirm(revision) }]} />
      </>)}
    </div>
    {!picking && (row.title || !blocks || blocks.length > 0) &&
      <RecordCopy key={revision} row={row} disabled={disabled} />}
    <div className="record-body" tabIndex={readable ? 0 : undefined} role={readable ? 'button' : undefined}
      aria-label={readable ? t('recordOpen') : undefined}
      onClick={event => {
        if (readable && !(event.target as Element).closest('button,input,canvas') && !window.getSelection()?.toString()) open();
      }}
      onKeyDown={event => {
        if (readable && event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
          event.preventDefault();
          open();
        }
      }}>
    {row.title && <strong>{row.title}</strong>}
    {!blocks && <p className="record-preview">{row.words}</p>}
    {(expanded || picking ? blocks : blocks?.slice(0, 4))?.map((b, i) =>
      <div key={i} className="record-line">
        {picking && !restricted && <input type="checkbox" aria-label={t('recordBlock') + ' ' + (i+1)} disabled={disabled}
          checked={!!picked && (!picked.blocks || picked.blocks.includes(i))} onChange={() => choose(i)} />}
        {isTask(b) && <input type="checkbox" aria-label={b.value} checked={b.kind === 'checked'}
          disabled={disabled || picking || row.archived} onChange={() => toggle(i)} />}
        {b.kind === 'image' ? full ? <Screenshot value={b.value} /> :
          <button className="record-link" onClick={() => expand(true)}><Image size={14} />{t('noteImage')}</button> :
          <p className={full || !expandable ? '' : 'record-preview'} data-kind={b.kind}>{b.kind === 'code' ? <RecordCode value={b.value} /> : b.value}</p>}
      </div>)}
    </div>
    {expanded && !full && <p role="status">{t(current.isFetching ? 'loading' : 'noteError')}</p>}
    {(expanded || expandable) && <button type="button" className="record-disclosure" aria-expanded={expanded}
      aria-label={t(expanded ? 'recordLess' : 'recordMore')} onClick={() => expand(!expanded)}>
      <ChevronDown size={16} aria-hidden />
    </button>}
  </article>;
}

function RecordCode({ value }: { value: string }) {
  const { t } = useLocale();
  const tokens = /(\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:const|let|var|function|return|if|else|import|from|async|await|export|type|true|false|null|class|new)\b|\b\d+\b)/g;
  return <code><small>{t('recordCodeLabel')}</small>
    {value.length > 8192 ? value : value.split(tokens).map((part, i) => i % 2 ?
      <span key={i} data-token={part.startsWith('//') ? 'comment' : /^['"]/.test(part) ? 'string' : /^\d/.test(part) ? 'number' : 'keyword'}>{part}</span> : part)}
  </code>;
}
