import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { NoteBlock } from '@twist/types';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';

export function blockText(block: NoteBlock) {
  return (block.kind === 'checked' ? '[x] ' : block.kind === 'task' ? '[ ] ' : '') + block.value;
}

export function richContent(blocks: NoteBlock[]) {
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');
  return {
    html: blocks.map(({ kind, value }) => {
      if (kind === 'code') return '<pre><code>' + escape(value).replaceAll('<br>', '\n') + '</code></pre>';
      if (kind === 'image') {
        if (!/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(value)) throw new Error('invalidRequest');
        return '<p><img src="' + value + '"></p>';
      }
      return kind === 'mark' ? '<p><strong>' + escape(value) + '</strong></p>' : '<p>' + escape(blockText({ kind, value })) + '</p>';
    }).join(''),
    text: blocks.filter(b => b.kind !== 'image').map(blockText).join('\n'),
  };
}

export async function copyBlocks(blocks: NoteBlock[]) {
  const { html, text } = richContent(blocks);
  // A trusted copy gesture works without granting the renderer clipboard read access.
  let copied = false;
  function copy(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/html', html);
    event.clipboardData.setData('text/plain', text);
    copied = true;
  }
  document.addEventListener('copy', copy);
  try { if (document.execCommand('copy') && copied) return; }
  finally { document.removeEventListener('copy', copy); }
  await navigator.clipboard.write([new ClipboardItem({
    'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }),
  })]);
}

export async function imageBlock(file: File): Promise<NoteBlock> {
  if (file.size > 8 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('noteLimit');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 16777216 || Math.max(bitmap.width, bitmap.height) > 8192) throw new Error('noteLimit');
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    const value = canvas.toDataURL('image/png');
    if (value.length > 8 * 1024 * 1024) throw new Error('noteLimit');
    return { kind: 'image', value };
  } finally { bitmap.close(); }
}

export function Screenshot({ value }: { value: string }) {
  const { t } = useLocale();
  const [failed, setFailed] = useState(false);
  const target = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    setFailed(false);
    let raw: string;
    try { raw = atob(value.slice(22)); }
    catch { setFailed(true); return; }
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    void createImageBitmap(new Blob([bytes], { type: 'image/png' })).then(bitmap => {
      if (live && target.current) {
        const canvas = target.current;
        canvas.width = Math.min(bitmap.width, 1200);
        canvas.height = Math.round(bitmap.height * canvas.width / bitmap.width);
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      }
      bitmap.close();
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [value]);
  return <><canvas hidden={failed} ref={target} aria-label={t('noteImage')} className="max-w-full" />
    {failed && <span role="alert">{t('noteError')}</span>}</>;
}

export function NoteBlocks({ blocks, change, loading }: {
  blocks: NoteBlock[]; change: (blocks: NoteBlock[]) => void; loading: (pending: boolean) => void;
}) {
  const { t } = useLocale();
  const [selected, select] = useState<number[]>([]);
  const [message, notify] = useState('');
  const pending = useRef(false);
  function replace(next: NoteBlock[]) {
    if (next.length > 200 || next.reduce((total, b) => total + b.value.length, 0) > 20 * 1024 * 1024) return notify('noteLimit');
    notify('');
    select([]);
    change(next);
  }
  function move(index: number, step: number) {
    const next = [...blocks];
    next.splice(index + step, 0, ...next.splice(index, 1));
    replace(next);
  }
  async function paste(event: React.ClipboardEvent) {
    const files = Array.from(event.clipboardData.files);
    if (!files.length) return;
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    loading(true);
    try {
      const next = [...blocks];
      for (const file of files) {
        next.push(await imageBlock(file));
        if (next.reduce((sum, b) => sum + b.value.length, 0) > 20 * 1024 * 1024) throw new Error('noteLimit');
      }
      replace(next);
    } catch { notify('noteLimit'); }
    finally { pending.current = false; loading(false); }
  }
  async function copy(all: boolean) {
    try {
      await copyBlocks(blocks.filter((_, i) => all || selected.includes(i)));
      notify('reviewCopied');
    } catch { notify('copyFailed'); }
  }
  return <div className="review-section" onPaste={paste}>
    <div className="review-path muted" tabIndex={0}>{t('notePaste')}</div>
    {blocks.map((block, i) => <div key={i} className="review-section">
      <div className="review-options">
        <label><input type="checkbox" checked={selected.includes(i)}
          onChange={e => select(e.target.checked ? [...selected, i] : selected.filter(n => n !== i))} />
          {i + 1} · {t(block.kind === 'image' ? 'noteImage' : block.kind === 'code' ? 'recordCode' : block.kind === 'mark' ? 'noteMark' : 'noteText')}</label>
        {(block.kind === 'task' || block.kind === 'checked') && <label><input type="checkbox" checked={block.kind === 'checked'}
          onChange={e => replace(blocks.map((b,n) => n === i ? { ...b, kind: e.target.checked ? 'checked' : 'task' } : b))} />{t('todoDone')}</label>}
        <IconButton label={t('noteUp')} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={14} /></IconButton>
        <IconButton label={t('noteDown')} disabled={i === blocks.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></IconButton>
        <IconButton label={t('noteRemove')} onClick={() => replace(blocks.filter((_, n) => n !== i))}><X size={14} /></IconButton>
      </div>
      {block.kind === 'image' ? <Screenshot value={block.value} /> :
        <textarea aria-label={t(block.kind === 'code' ? 'recordCode' : block.kind === 'mark' ? 'noteMark' : 'noteText')} data-kind={block.kind} className="review-path custom-scrollbar"
          rows={block.kind === 'mark' ? 1 : 3} maxLength={32000} value={block.value}
          onChange={e => replace(blocks.map((b,n) => n === i ? { ...b, value: e.target.value } : b))} />}
    </div>)}
    <div className="review-options">
      {(['text', 'mark'] as const).map(kind => <button className="action" key={kind}
        onClick={() => replace([...blocks, { kind, value: '' }])}>+ {t(kind === 'mark' ? 'noteMark' : 'noteText')}</button>)}
      <button className="action" disabled={!selected.length} onClick={() => copy(false)}>{t('noteCopySelected')}</button>
      <button className="action" disabled={!blocks.length} onClick={() => copy(true)}>{t('noteCopyAll')}</button>
      <span role="status">{message && t(message)}</span>
    </div>
  </div>;
}
