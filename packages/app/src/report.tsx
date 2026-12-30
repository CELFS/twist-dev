import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useLocale } from '@twist/i18n';
import type { Note, NoteIndex } from '@twist/types';
import { Modal } from '@twist/ui';
import { writeClipboard } from './copy-gesture';
import { notes } from './notebook';

export function dateKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function week(date: Date) {
  const start = new Date(date);
  start.setDate(date.getDate() - (date.getDay() + 6) % 7);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { from: dateKey(start), to: dateKey(end) };
}

type Row = NoteIndex & { name: string };
export const literal = (s: string) => s.replace(/[&<>]/g, c => '&#' + c.charCodeAt(0) + ';')
  .replace(/[\\`*_{}[\]()#+.!|~-]/g, '\\$&');

export function markdownBlock(block: Note['blocks'][number]) {
  if (block.kind === 'code') {
    const runs = block.value.match(/`+/g) ?? [];
    const fence = '`'.repeat(runs.reduce((n, run) => Math.max(n, run.length + 1), 3));
    return fence + '\n' + block.value + '\n' + fence;
  }
  const text = literal(block.value);
  if (block.kind === 'image') return '![](' + block.value + ')';
  if (block.kind === 'mark') return '**' + text + '**';
  if (block.kind === 'task' || block.kind === 'checked') return '- [' + (block.kind === 'checked' ? 'x' : ' ') + '] ' + text.replaceAll('\n', '\n  ');
  return text;
}

export function paragraph(row: Row, note: Note, label: string) {
  // A journal entry may have become private while the report was being assembled.
  if (note.revision !== row.revision || note.project !== row.project || note.id !== row.id ||
    (note.kind !== 'work' && note.kind !== 'todo')) throw new Error('reviewChanged');
  const heading = [note.day, row.name, note.version].filter(Boolean).map(literal).join(' · ');
  const box = note.kind === 'todo' ? (note.done ? '[x] ' : '[ ] ') : '';
  return ['## ' + heading, '- ' + box + label + (note.title ? ' · ' + literal(note.title) : ''), ...note.blocks.map(markdownBlock)].join('\n\n');
}

export function Report({ close }: { close: () => void }) {
  const { t } = useLocale();
  const [range, update] = useState(() => week(new Date()));
  const [chosen, select] = useState<number[]>([]);
  const valid = !!range.from && range.to >= range.from;
  const list = useQuery({ queryKey: ['report', range], gcTime: 0, enabled: valid,
    queryFn: ({ signal }) => notes<Row[]>({ action: 'report', ...range }, signal) });
  const rows = [...(list.data ?? [])].sort((a,b) => a.day.localeCompare(b.day) || a.project - b.project || a.id - b.id);
  const picked = rows.filter(row => chosen.includes(row.id));
  const output = useMutation({
    mutationFn: async (download: boolean) => {
      let content = '# ' + t('weekly') + ' · ' + range.from + ' — ' + range.to;
      for (const row of picked) {
        const saved = await notes<Note>({ action: 'read', project: row.project, id: row.id });
        content += '\n\n' + paragraph(row, saved, t(saved.kind));
        if (content.length > 32 * 1024 * 1024) throw new Error('noteLimit');
      }
      if (!download) {
        await writeClipboard(content);
        return 'reviewCopied';
      }
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }));
      anchor.download = range.from + '_' + range.to + '.md';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
      return 'reportExport';
    },
  });
  function dates(value: typeof range) { update(value); select([]); output.reset(); }
  return <Modal title={t('weekly')} description={t('reportRange')} closeLabel={t('close')}
    onDismiss={() => { if (!output.isPending) close(); }}>
    <fieldset className="review-panel" disabled={output.isPending}>
      <div className="review-options">
        <button className="action" onClick={() => dates(week(new Date()))}>{t('thisWeek')}</button>
        {(['from', 'to'] as const).map(field => <input key={field} type="date" aria-label={t(field === 'from' ? 'dateFrom' : 'dateTo')}
          value={range[field]} onChange={e => dates({ ...range, [field]: e.target.value })} />)}
      </div>
      {list.isError && <span className="error">{t('noteError')}</span>}
      {rows.map(row => <label className="review-section" key={row.id}>
        <input type="checkbox" checked={chosen.includes(row.id)} onChange={e => {
          select(e.target.checked ? [...chosen, row.id] : chosen.filter(id => id !== row.id)); output.reset();
        }} />{[row.day, row.name, row.version, t(row.kind), row.title || row.words || t('noteImage')].filter(Boolean).join(' · ')}
      </label>)}
      <div className="review-options">
        <button className="action" disabled={!picked.length} onClick={() => output.mutate(false)}>{t('noteCopySelected')}</button>
        <button className="action" disabled={!picked.length} onClick={() => output.mutate(true)}>{t('reportExport')}</button>
        <span role="status">{output.error ? t(output.error.message === 'reviewChanged' ? 'reviewChanged' : 'noteError') : output.data && t(output.data)}</span>
      </div>
    </fieldset>
  </Modal>;
}
