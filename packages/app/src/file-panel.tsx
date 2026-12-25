import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, FileText, Folder, Pencil, RefreshCw, Save, WrapText, X } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { DirectoryItem, EditorPosition, FileContent, FileDraft } from '@twist/types';
import { IconButton } from '@twist/ui';
import { useLiveRead } from './live';

const CodeEditor = lazy(() => import('./code-editor'));

export function FilePanel({ id, selected, open, path, setPath }: {
  id: number; selected?: string; open: (path: string) => void; path: string; setPath: (path: string) => void;
}) {
  const { t } = useLocale();
  const [entries, setEntries] = useState<DirectoryItem[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useLiveRead(id, JSON.stringify([path, retry]), async signal => {
    try {
      const next = await workspaceRequest<DirectoryItem[]>(routes.files, id, { action: 'list', path }, signal);
      if (!signal.aborted) { setEntries(next); setError(''); }
    } catch (err) {
      if (!signal.aborted) setError((err as Error).message);
    }
  });
  function enter(value: string) {
    setEntries(undefined);
    setError('');
    setPath(value);
  }
  return <div className="source-panel">
    <div className="source-tools">
      <IconButton label={t('upFolder')} disabled={!path} onClick={() => enter(path.split('/').slice(0, -1).join('/'))}>
        <ArrowUp size={15} />
      </IconButton>
      <strong className="truncate" title={path}>/{path}</strong>
      <IconButton label={t('refresh')} onClick={() => setRetry(n => n + 1)}><RefreshCw size={14} /></IconButton>
    </div>
    {error ? <p className="error" role="alert">{t(error)}</p> : !entries?.length ?
      <p className="empty">{t(entries ? 'emptyFolder' : 'loading')}</p> : entries.map(item => {
        const Icon = item.directory ? Folder : FileText;
        const full = path ? path + '/' + item.name : item.name;
        return <button key={full} className="file-entry" title={full} aria-pressed={full === selected}
          onClick={() => item.directory ? enter(full) : open(full)}>
          <Icon size={15} className={item.directory ? 'accent' : 'muted'} /><span className="truncate">{item.name}</span>
        </button>;
      })}
  </div>;
}

export function FileView({ id, path, connected, paused, close, report, wrapped, toggle, draft, position, editing }: {
  editing: React.RefObject<boolean>;
  draft: React.RefObject<FileDraft | undefined>; position: React.RefObject<EditorPosition | undefined>;
  id: number; path: string; connected: boolean; paused: boolean; close: () => void;
  report: (dirty: boolean, saving: boolean) => void; wrapped: boolean; toggle: () => void;
}) {
  const { t } = useLocale();
  const [base, setBase] = useState(() => draft.current?.base);
  const [text, setText] = useState(() => draft.current?.text ?? '');
  const [saveError, setSaveError] = useState('');
  const [disk, setDisk] = useState<FileContent>();
  const [edit, setEdit] = useState(() => editing.current || !!draft.current);
  useLayoutEffect(() => { editing.current = edit; }, [edit, editing]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [auto, setAuto] = useState(() => {
    // A transferred draft must be compared with the current disk version before any write.
    if (draft.current) return false;
    try { return localStorage.getItem('twist.autoSave') === '1'; } catch { return false; }
  });
  const dirty = !!base && text !== base.text;
  const latest = useRef({ dirty, saving });
  useLayoutEffect(() => {
    draft.current = base && dirty ? { base, text } : undefined;
  }, [base, dirty, draft, text]);
  useLayoutEffect(() => {
    latest.current = { dirty, saving };
    report(dirty, saving);
  }, [dirty, saving, report]);

  useLiveRead(connected && !saving ? id : undefined, JSON.stringify([path, retry]), async signal => {
    try {
      const result = await workspaceRequest<FileContent>(routes.files, id,
        { action: 'read', path, version: disk?.version ?? base?.version ?? '' }, signal);
      if (signal.aborted || latest.current.saving) return;
      if ('text' in result) {
        if (latest.current.dirty) {
          setDisk(result);
          setAuto(false);
        }
        else { setText(result.text); setBase(result); setDisk(undefined); }
      }
      setError('');
    } catch (err) {
      if (!signal.aborted) setError((err as Error).message);
    }
  });

  async function save(reviewed = false) {
    if (paused || !connected || !base || !edit || !dirty || latest.current.saving || (disk && !reviewed)) return;
    latest.current.saving = true;
    setSaving(true);
    setSaveError('');
    try {
      const { version } = await workspaceRequest<{ version: string }>(routes.files, id,
        { action: 'save', path, text, version: (disk ?? base).version });
      setBase({ text, version });
      setDisk(undefined);
    } catch (err) {
      setAuto(false);
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    if (paused || !auto || !connected || !edit || !dirty || saving || error || disk) return;
    let timer: number;
    function schedule() {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => void save(), 1000);
    }
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [paused, auto, connected, edit, dirty, saving, error, disk, text, base]);

  return <div className="editor-panel">
    <div className="editor-bar">
      <span className="truncate" title={path}>{dirty && '● '}{path}</span>
      {edit ? <>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={auto} disabled={!!disk || saving} onChange={e => {
            setAuto(e.target.checked);
            try { localStorage.setItem('twist.autoSave', e.target.checked ? '1' : '0'); } catch {}
          }} />{t('autoSave')}
        </label>
        {!disk && <button className="action primary" disabled={!connected || !dirty || saving} onClick={() => void save()}>
          <Save size={14} />{t('save')}
        </button>}
      </> : <button className="action" disabled={!base || !connected} onClick={() => setEdit(true)}>
        <Pencil size={14} />{t('edit')}
      </button>}
      <IconButton label={t('wordWrap')} aria-pressed={wrapped} onClick={toggle}><WrapText size={16} /></IconButton>
      <IconButton label={t('close')} disabled={saving} onClick={close}><X size={16} /></IconButton>
    </div>
    {disk && <div className="editor-bar conflict-bar">
      <p>{t('diskChanged')}</p>
      <button disabled={saving} className="action" onClick={() => {
        setBase(disk); setText(disk.text); setDisk(undefined); setAuto(false); setSaveError('');
      }}>{t('useDisk')}</button>
      <button disabled={saving || !connected || !dirty} className="action primary" onClick={() => void save(true)}>
        {t('saveReviewed')}
      </button>
    </div>}
    {saveError && saveError !== error && !disk && <p role="alert" className="error p-2 text-sm">{t(saveError)}</p>}
    {error && <p role="alert" className="error p-2 text-sm">{t(error)}
      <IconButton label={t('refresh')} onClick={() => setRetry(n => n + 1)}><RefreshCw size={14} /></IconButton></p>}
    {base ? <Suspense fallback={<p className="empty">{t('loading')}</p>}>
      <CodeEditor path={path} text={text} compare={disk?.text} editable={edit} wrap={wrapped} position={position}
        change={value => { latest.current.dirty = value !== base.text; setText(value); }} save={() => void save()} />
    </Suspense> : !error && <p className="empty">{t('loading')}</p>}
  </div>;
}
