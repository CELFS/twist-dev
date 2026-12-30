import type { Note, NoteIndex } from '@twist/types';
import { notes } from './notebook';
import { writeClipboard } from './copy-gesture';
import { literal, markdownBlock } from './report';

export type Picked = Map<number, { project: number; revision: number; blocks?: number[] }>;

export async function exportRecords(chosen: Picked, heading: string, download: boolean, signal: AbortSignal) {
  let content = '# ' + literal(heading);
  for (const [id, selection] of chosen) {
    const { project } = selection;
    const note = await notes<Note>({ action: 'read', project, id }, signal);
    if (note.id !== id || note.project !== project || note.revision !== selection.revision ||
        (note.kind !== 'work' && note.kind !== 'todo')) throw new Error('recordConflict');
    const blocks = note.blocks.filter((_, i) => !selection.blocks || selection.blocks.includes(i));
    const title = [note.day, selection.blocks ? '' : note.version, selection.blocks ? '' : note.title].filter(Boolean).map(literal).join(' · ');
    content += '\n\n## ' + title;
    if (!selection.blocks && note.kind === 'todo') content += '\n\n- [' + (note.done ? 'x' : ' ') + '] ' + literal(note.title || note.day);
    for (const block of blocks) {
      content += '\n\n' + markdownBlock(block);
      if (content.length > 32 * 1024 * 1024) throw new Error('recordSize');
    }
  }
  // Recheck the entire selection after loading attachments, including changes to privacy.
  const projects = [...new Set([...chosen.values()].map(row => row.project))];
  const latest = await notes<NoteIndex[]>({ action: 'daily', projects, count: false }, signal);
  signal.throwIfAborted();
  for (const [id, selection] of chosen) {
    if (!latest.some(row => row.id === id && row.project === selection.project && row.revision === selection.revision &&
      (row.kind === 'work' || row.kind === 'todo'))) throw new Error('recordConflict');
  }
  if (!download) {
    await writeClipboard(content);
    return 'reviewCopied';
  }
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }));
  anchor.download = 'records-' + Date.now() + '.md';
  try { anchor.click(); }
  finally { window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000); }
  return 'recordExported';
}
