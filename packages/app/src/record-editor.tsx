import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Braces, Check, ImagePlus, ListTodo, Plus, Type, X } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Note, NoteBlock } from '@twist/types';
import { IconButton, ResizeHandle, SelectMenu } from '@twist/ui';
import { Screenshot } from './note-blocks';
import { hasContent, isTask, type useRecordDraft } from './record-draft';

function NoteEntry({ disabled, children }: { disabled: boolean; children: ReactNode }) {
  const { t } = useLocale();
  const entry = useRef<HTMLDivElement>(null);
  const [height, resize] = useState<number>();
  const [preview, setPreview] = useState<number | null>(null);
  const min = 60;
  const [{ current, max }, measure] = useState({ current: min, max: min });
  useLayoutEffect(() => {
    const node = entry.current!;
    const panel = node.closest<HTMLElement>('.records')!;
    const list = panel.querySelector<HTMLElement>('.record-list')!;
    const update = () => {
      const current = node.offsetHeight;
      const available = current + list.clientHeight - (panel.scrollHeight - panel.clientHeight);
      measure({ current, max: Math.max(min, available) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    observer.observe(panel);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  const size = preview ?? height;
  const value = Math.min(max, size ?? current);
  return <div className="record-entry" id="note-entry" ref={entry} data-sized={size !== undefined || undefined}
    style={{ height: size === undefined ? undefined : value }}>
    <ResizeHandle label={t('recordResize')} target="note-entry" axis="y" reverse value={value} min={min} max={max}
      disabled={disabled || max === min} onPreview={setPreview} onCommit={resize} />
    {children}
  </div>;
}

export function RecordEditor({ draft, disabled, project, finish, center, discard }: {
  project: string; finish?: () => void; center?: boolean; discard?: () => void;
  draft: ReturnType<typeof useRecordDraft>; disabled: boolean;
}) {
  const { t } = useLocale();
  const { state, store } = draft;
  const { note, images, error, dirty, saving } = state;
  const { blocks } = note;
  const populated = hasContent(note);
  const canSave = !!note.id || populated;
  const [notice, notify] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLFieldSetElement>(null);
  function focus(i: number) {
    requestAnimationFrame(() => root.current?.querySelector<HTMLTextAreaElement>('[data-index="' + i + '"]')?.focus());
  }
  function insert(kind: 'text' | 'code' | 'task', i = blocks.length) {
    if (blocks.length >= 200 || images) return;
    const next = [...blocks];
    if (next.length === 1 && !next[0]!.value && next[0]!.kind === 'text') next.length = 0;
    i = Math.min(i, next.length);
    next.splice(i, 0, { kind, value: '' });
    store.change({ blocks: next });
    focus(i);
  }
  function patch(i: number, change: Partial<NoteBlock>) {
    store.change({ blocks: blocks.map((b,n) => n === i ? { ...b, ...change } : b) });
  }
  function attach(files: FileList) {
    if (disabled) return;
    notify('');
    void store.attach([...files]).catch(() => notify('noteLimit'));
  }
  async function next() {
    if (await store.flush()) {
      if (finish) return finish();
      if (center) return;
      store.reset();
      notify('');
      focus(0);
    }
  }
  const composer = !finish && !center;
  const inputs = <div className="record-inputs custom-scrollbar">
      {note.title && <strong className="record-title">{note.title}</strong>}
      {blocks.map((b, i) => <div className="record-line" key={i}>
        {isTask(b) && <input type="checkbox" aria-label={t('todoDone')} checked={b.kind === 'checked'}
          onChange={e => patch(i, { kind: e.target.checked ? 'checked' : 'task' })} />}
        {b.kind === 'image' ? <Screenshot value={b.value} /> :
          <textarea className="custom-scrollbar" data-index={i} data-long={b.value.length > 4096 || undefined} data-kind={b.kind} rows={isTask(b) ? 1 : 2}
            placeholder={t(b.kind === 'code' ? 'recordCodePrompt' : isTask(b) ? 'todo' : 'recordPrompt')} aria-label={t(b.kind === 'code' ? 'recordCode' : isTask(b) ? 'todo' : 'noteText')}
            value={b.value} spellCheck={false} onChange={e => patch(i, { value: e.target.value })}
            onPaste={e => {
              if (e.clipboardData.files.length) return;
              const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
              if (text.length < 4096) return;
              // Apply long multiline pastes as one block rather than thousands of line insertions.
              e.preventDefault();
              const input = e.currentTarget;
              const start = input.selectionStart;
              patch(i, { value: b.value.slice(0, start) + text + b.value.slice(input.selectionEnd) });
              const caret = start + text.length;
              requestAnimationFrame(() => {
                if (document.activeElement === input) input.setSelectionRange(caret, caret);
              });
            }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
              if (isTask(b) && e.key === 'Enter' && e.currentTarget.selectionStart === b.value.length && b.value.trim()) {
                e.preventDefault();
                insert('task', i + 1);
              }
            }} />}
        {(blocks.length > 1 || b.kind !== 'text') && <IconButton label={t('noteRemove')} disabled={images}
          onClick={() => {
            store.change({ blocks: blocks.length === 1 ? [{ kind: 'text', value: '' }] : blocks.filter((_, n) => n !== i) });
            focus(Math.max(0, i - 1));
          }}><X size={13} /></IconButton>}
      </div>)}
    </div>;
  const info = <div className="record-foot muted">
      <span role="status">{saving || images || dirty && !error ? t('recordSaving') :
        note.id && !error && (!composer || populated) ? <><Check size={12} />{t('recordSaved')}</> : null}</span>
      <small className="truncate">{finish ? t('recordInline') : project}</small>
      {composer && <kbd aria-label={t('recordLineBreak')}>⇧ ↵</kbd>}
    </div>;
  return <fieldset className="record-editor" disabled={disabled}
    onCompositionStart={() => store.compose(true)} onCompositionEnd={() => store.compose(false)}
    onKeyDown={e => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (!e.repeat && !error && canSave) void next();
      }
    }}
    onPaste={e => {
      if (e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files); }
    }}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
    onDrop={e => {
      if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); attach(e.dataTransfer.files); }
    }} ref={root}>
    {composer ? <NoteEntry disabled={disabled}>{inputs}{info}</NoteEntry> : inputs}
    <div className="record-bar record-tools">
      <SelectMenu label={t('daily')} value={note.kind} options={['work', 'todo', 'private'].map(value => ({ value, label: t(value) }))}
        onChange={kind => { if (kind !== note.kind) store.change({ kind: kind as Note['kind'], done: false }); }} />
      {note.kind === 'todo' && <input type="checkbox" aria-label={t('todoDone')} checked={note.done}
        onChange={e => store.change({ done: e.target.checked })} />}
      <IconButton label={t('noteText')} disabled={images || blocks.length >= 200} onClick={() => insert('text')}><Type size={14} /></IconButton>
      <IconButton label={t('recordTask')} disabled={images || blocks.length >= 200} onClick={() => insert('task')}><ListTodo size={16} /></IconButton>
      <IconButton label={t('recordCode')} disabled={images || blocks.length >= 200} onClick={() => insert('code')}><Braces size={15} /></IconButton>
      <input hidden type="file" ref={picker} accept="image/png,image/jpeg,image/webp" multiple
        onChange={e => { if (e.target.files) attach(e.target.files); e.target.value = ''; }} />
      <IconButton label={t('noteImage')} disabled={images} onClick={() => picker.current?.click()}><ImagePlus size={15} /></IconButton>
      {!center && <button className="record-next" disabled={images || !!error || saving || !canSave}
        title={composer ? t('recordNext') + ' · ' + (navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl') + ' ↵' : undefined} onClick={next}>
        {finish ? <Check size={14} /> : <Plus size={13} />}<span>{t(finish ? 'recordFinish' : 'noteNew')}</span></button>}
    </div>
    {!composer && info}
    {(error || notice || dirty && !canSave) && <div role="alert" className="muted">
      {notice && <button onClick={() => notify('')}>{t(notice)} ×</button>}
      {(error || dirty && !canSave) && <>
        <span className="error">{t(error || 'recordEmpty')}</span>
        {error === 'noteError' && <button className="action" onClick={() => void store.flush()}>{t('recordRetry')}</button>}
        {error === 'recordConflict' && hasContent(note) && <button className="action" onClick={() => void store.keep()}>{t('recordKeep')}</button>}
        <button className="action" onClick={() => { store.reset(); discard?.(); }}>{t('discardDraft')}</button>
      </>}
    </div>}
  </fieldset>;
}
