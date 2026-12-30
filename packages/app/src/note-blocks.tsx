import { writeClipboard } from './copy-gesture';
import { useContext, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Ellipsis, Trash2, X, ZoomIn } from 'lucide-react';
import type { NoteBlock } from '@twist/types';
import { useLocale } from '@twist/i18n';
import { ActionMenu, IconButton, Modal } from '@twist/ui';
import { CommandWorkspace, menuAnchor, menuKey } from './context-menu';

declare global {
  interface Window {
    twistCopyNoteImage?: (png: Uint8Array) => Promise<void>;
  }
}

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
  await writeClipboard(text, html);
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

function pngBytes(value: string) {
  const raw = atob(value.slice(22));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

type ImageProps = { value: string; remove?: () => void; disabled?: boolean; expand?: () => void };

export function Screenshot(props: ImageProps) {
  const { t } = useLocale();
  const [viewing, view] = useState(false);
  const close = () => view(false);
  return <>
    <ImageSurface {...props} zoom={() => view(true)} />
    {viewing && <div className="contents" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
      onPaste={e => e.stopPropagation()} onDrop={e => e.stopPropagation()}>
      <Modal title={t('notePreviewImage')} description="" closeLabel={t('close')} onDismiss={close} onOverlayClick={close}>
        <ImageSurface value={props.value} />
      </Modal>
    </div>}
  </>;
}

function ImageSurface({ value, remove, disabled, expand, zoom }: ImageProps & { zoom?: () => void }) {
  const { t } = useLocale();
  const workspace = useContext(CommandWorkspace);
  const [menu, show] = useState<ReturnType<typeof menuAnchor>>();
  const [failed, setFailed] = useState(false);
  const target = useRef<HTMLCanvasElement>(null);
  function open(event: React.MouseEvent | React.KeyboardEvent) {
    event.preventDefault();
    event.stopPropagation();
    show(menuAnchor(event, event.currentTarget as HTMLElement));
  }
  async function copy() {
    try {
      // The displayed canvas can be scaled down. Copy the stored PNG at full resolution.
      const bytes = pngBytes(value);
      if (window.twistCopyNoteImage) await window.twistCopyNoteImage(bytes);
      else await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
      workspace?.notify('fileCopied', t('noteImage'));
    } catch { workspace?.notify('copyFailed', t('noteImage')); }
  }
  const items = [
    { label: t('noteCopyImage'), icon: <Copy size={14} />, immediate: true, disabled: failed, run: copy },
    ...(remove ? [{ label: t('noteRemoveImage'), icon: <Trash2 size={14} />, disabled, run: remove }] : []),
  ];
  const maxWidth = expand ? 480 : zoom ? 1200 : undefined;
  useEffect(() => {
    let live = true;
    setFailed(false);
    let bytes: ReturnType<typeof pngBytes>;
    try { bytes = pngBytes(value); }
    catch { setFailed(true); return; }
    void createImageBitmap(new Blob([bytes], { type: 'image/png' })).then(bitmap => {
      if (live && target.current) {
        const canvas = target.current;
        canvas.width = maxWidth ? Math.min(bitmap.width, maxWidth) : bitmap.width;
        canvas.height = Math.max(1, Math.round(bitmap.height * canvas.width / bitmap.width));
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      }
      bitmap.close();
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [value, maxWidth]);
  const events = { onContextMenu: open, onKeyDown: (e: React.KeyboardEvent) => { if (menuKey(e)) open(e); } };
  return <>{zoom ? <button type="button" hidden={failed} className="record-image" data-collapsed={!!expand}
      aria-label={t(expand ? 'recordMore' : 'notePreviewImage')} onClick={expand ?? zoom} {...events}>
      <canvas ref={target} aria-label={t('noteImage')} className="max-w-full" />
      {!expand && <ZoomIn size={26} aria-hidden />}
    </button> : <canvas hidden={failed} ref={target} aria-label={t('noteImage')} className="record-image-view" tabIndex={0} {...events} />}
    {failed && <span role="alert">{t('noteError')}</span>}
    {remove && <ActionMenu items={items} trigger={
      <IconButton label={t('noteImageOptions')}><Ellipsis size={15} /></IconButton>} />}
    {menu && <ActionMenu items={items} context={{ target: menu.target, dismiss: () => show(undefined) }}
      trigger={<span aria-hidden style={{ position: 'fixed', left: menu.left, top: menu.top, pointerEvents: 'none' }} />} />}
  </>;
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
        {block.kind !== 'image' && <IconButton label={t('noteRemove')} onClick={() => replace(blocks.filter((_, n) => n !== i))}><X size={14} /></IconButton>}
      </div>
      {block.kind === 'image' ? <div className="record-line"><Screenshot value={block.value}
        remove={() => replace(blocks.filter((_, n) => n !== i))} /></div> :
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
