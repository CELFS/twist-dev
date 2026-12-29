import { useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Copy } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';
import type { Note, NoteIndex } from '@twist/types';
import { notes } from './notebook';
import { copyBlocks } from './note-blocks';

export function RecordCopy({ row, disabled }: { row: NoteIndex; disabled: boolean }) {
  const { t } = useLocale();
  const [result, setResult] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(''), 1800);
    return () => window.clearTimeout(timer);
  }, [result]);
  const Icon = !result ? Copy : result === 'reviewCopied' ? Check : CircleAlert;
  async function copy() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    try {
      const { project, id, revision } = row;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
      const note = await notes<Note>({ action: 'read', project, id }, signal);
      signal.throwIfAborted();
      if (note.project !== project || note.id !== id || note.revision !== revision) return setResult('recordStale');
      const blocks = [...note.blocks];
      if (note.title) blocks.unshift({ kind: 'text', value: note.title });
      await copyBlocks(blocks);
      setResult('reviewCopied');
    } catch { setResult('copyFailed'); }
    finally { request.current = null; }
  }
  return <IconButton className="icon-button record-copy" label={t(result || 'noteCopyAll')} disabled={disabled}
    onClick={copy}><Icon size={14} /></IconButton>;
}
