import { createRef, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, CodeXml, Keyboard, RefreshCw, Save, WrapText, X } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { commandHint, dependencyTypePath, routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { EditorPosition, FileContent, FileDraft } from '@twist/types';
import { IconButton, Loading, Modal, Spinner } from '@twist/ui';
import { HtmlPreview } from './html-preview';
import { EditorPath } from './editor-path';
import { FileTree, revealRow, type FileTarget } from './file-tree';
import type { useFileActions } from './file-actions';
import { useLiveRead } from './live';
import type { FileTab } from './file-tabs';
import type { EditorJump, OpenDefinition } from './navigation';
import type { EditorModels } from './editor-models';
import type { ReportMetrics } from './editor-status';
import type { LineHistory } from './line-blame';

const MarkdownView = lazy(() => import('./markdown-view'));
const CodeEditor = lazy(() => import('./code-editor'));

export function useFilePanel({ actions, memory, id, branch, selected, open, expandedFolders, setExpandedFolders }: {
  memory: { treeTop: number; treePath?: string };
  actions: ReturnType<typeof useFileActions>;
  id?: number; branch?: string; selected?: { path: string }; open: (path: string, permanent?: boolean) => void;
  expandedFolders: Set<string>; setExpandedFolders: React.Dispatch<React.SetStateAction<Set<string>>>;
}) {
  const { t } = useLocale();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = panel.current;
    const pane = node?.closest('.pane-content');
    if (!node || !pane) return;
    // Expanded directories arrive asynchronously. Preserve the requested offset until they fit.
    let restoring = memory.treeTop > 0;
    const observer = new ResizeObserver(restore);
    function restore() {
      if (!restoring) return;
      pane!.scrollTop = memory.treeTop;
      if (pane!.scrollTop >= memory.treeTop - 1) finish();
    }
    function finish() {
      restoring = false;
      observer.disconnect();
    }
    function remember() {
      if (!restoring) memory.treeTop = Math.max(0, pane!.scrollTop);
    }
    pane.scrollTop = memory.treeTop;
    if (restoring) observer.observe(node);
    pane.addEventListener('scroll', remember);
    pane.addEventListener('wheel', finish);
    pane.addEventListener('pointerdown', finish);
    pane.addEventListener('keydown', finish);
    return () => {
      finish();
      pane.removeEventListener('scroll', remember);
      pane.removeEventListener('wheel', finish);
      pane.removeEventListener('pointerdown', finish);
      pane.removeEventListener('keydown', finish);
    };
  }, [id, branch, memory]);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(0);
  const row = useMemo(() => createRef<HTMLButtonElement>(), [id, branch, selected]);
  const [target, setTarget] = useState<FileTarget>();
  const reveal = useCallback((ready: boolean, automatic = false) => {
    if (!ready || id === undefined || !selected) return setTarget(undefined);
    if (automatic && selected.path === memory.treePath) {
      setTarget(old => old?.row === row ? old : { path: selected.path, row, preserve: true });
      return;
    }
    memory.treePath = selected.path;
    // Repeated clicks in the editor can use the mounted row without re-rendering the tree.
    if (row.current) return revealRow(row.current);
    setTarget({ path: selected.path, row });
  }, [id, memory, row, selected]);
  function toggle(path: string, expandOnly = false) {
    setExpandedFolders(current => {
      if (expandOnly && current.has(path)) return current;
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }
  return {
    reveal,
    revealDirectory(project: number, path: string) {
      if (path) toggle(path, true);
      setTarget({ project, path, row: createRef<HTMLButtonElement>() });
    },
    tools: id !== undefined && <>{actions.create}<IconButton label={t('refresh')} loading={pending > 0}
      onClick={() => setRetry(n => n + 1)}><RefreshCw size={14} /></IconButton></>,
    content: id !== undefined && <div ref={panel} className="source-panel">
      <FileTree menu={actions.menu} key={JSON.stringify([id, branch])} id={id} path="" open={open} expandedFolders={expandedFolders}
        target={target?.row === row || (!selected && target?.project === id) ? target : undefined}
        toggle={toggle} retry={retry} setPending={setPending} />
    </div>,
  };
}

export function FileView({ open, tabs, openDefinition, autoSave, models, metrics, id, path, jump, trackText, connected, paused, close, report, reveal, wrapped, toggle, draft, position, editing, composing, setComposing, fileHistory, lineHistory }: {
  open: (path: string) => void;
  autoSave: boolean;
  models: EditorModels;
  composing: boolean; setComposing: (active: boolean) => void;
  fileHistory?: React.ReactNode;
  lineHistory?: LineHistory;
  reveal: (ready: boolean, automatic?: boolean) => void;
  metrics: React.RefObject<ReportMetrics | null>;
  trackText?: boolean;
  jump?: EditorJump; tabs: FileTab[]; openDefinition: OpenDefinition;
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
  const commands = useRef<(() => void) | null>(null);
  const composingNow = useRef(false);
  const deferredRead = useRef(false);
  const [cancel, setCancel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  // A restored tab or draft may no longer have a readable file in this checkout.
  const readable = connected && error === '';
  useLayoutEffect(() => { reveal(readable, true); }, [reveal, readable]);
  const [retry, setRetry] = useState(0);
  // A transferred draft must be compared with the current disk version before any write.
  const [protectedDraft, protect] = useState(() => !!draft.current);
  const [editedWithAutoSave, allowAutoSave] = useState(false);
  const auto = autoSave && editedWithAutoSave && !protectedDraft && !saveError;
  useLayoutEffect(() => { if (!autoSave) allowAutoSave(false); }, [autoSave]);
  const dirty = !!base && text !== base.text;
  const [preview, setPreview] = useState(false);
  useLayoutEffect(() => { setPreview(false); }, [jump, disk]);
  const showMarkdown = preview && !disk && (readable || dirty);
  const latest = useRef({ dirty, saving, cancel });
  useLayoutEffect(() => {
    editing.current = dirty;
    draft.current = base && dirty ? { base, text } : undefined;
  }, [base, dirty, draft, editing, text]);
  useLayoutEffect(() => {
    latest.current = { dirty, saving, cancel };
    report(dirty, saving);
  }, [dirty, saving, cancel, report, trackText && text]);

  useLiveRead(connected && !saving ? id : undefined, JSON.stringify([path, retry]), async signal => {
    try {
      const action = path.endsWith('.json') || !dependencyTypePath(path) ? 'read' : 'readDeclaration';
      const result = await workspaceRequest<FileContent>(routes.files, id,
        { action, path, version: disk?.version ?? base?.version ?? '' }, signal);
      if (signal.aborted || latest.current.saving) return;
      if ('text' in result) {
        // Replacing the model or opening a comparison would interrupt the input method.
        if (composingNow.current) {
          deferredRead.current = true;
          return;
        }
        if (latest.current.dirty && result.text === base?.text) {
          // A metadata-only change does not require a comparison or replacing the draft.
          setBase(result);
          setDisk(undefined);
          setSaveError('');
        } else if (latest.current.dirty && result.text !== draft.current?.text) {
          setDisk(result);
          protect(true);
        }
        else { setText(result.text); setBase(result); setDisk(undefined); setSaveError(''); }
      }
      setError('');
    } catch (err) {
      if (signal.aborted || latest.current.saving) return;
      const message = (err as Error).message;
      if (message === 'fileMissing') {
        setDisk(undefined);
        if (!latest.current.dirty) {
          setBase(undefined);
          setText('');
        }
      }
      setError(message);
    }
  });

  function composition(active: boolean) {
    composingNow.current = active;
    setComposing(active);
    if (!active && deferredRead.current) {
      deferredRead.current = false;
      setRetry(n => n + 1);
    }
  }

  function discardDraft() {
    if (latest.current.saving) return;
    const source = disk ?? base;
    latest.current.dirty = false;
    setBase(source);
    setText(source?.text ?? '');
    setDisk(undefined);
    setSaveError('');
    protect(false);
    setCancel(false);
  }
  async function save(reviewed = false) {
    if (composingNow.current || paused || !connected || !base || base.readOnly || disk?.readOnly || !latest.current.dirty || latest.current.cancel ||
      latest.current.saving || (disk && !reviewed)) return;
    latest.current.saving = true;
    setSaving(true);
    setSaveError('');
    try {
      const { version } = await workspaceRequest<{ version: string }>(routes.files, id,
        { action: 'save', path, text, version: (disk ?? base).version });
      protect(false);
      setBase({ text, version });
      setDisk(undefined);
    } catch (err) {
      protect(true);
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    if (composing || paused || cancel || !auto || !connected || !dirty || saving || error || disk) return;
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
  }, [composing, paused, cancel, auto, connected, dirty, saving, error, disk, text, base]);

  return <div className="editor-panel">
    <div className="editor-bar flex-wrap">
      <EditorPath path={path} dirty={dirty} />
      {fileHistory}
      {/\.(md|markdown)$/i.test(path) && <IconButton label={t(showMarkdown ? 'markdownSource' : 'markdownPreview')}
        aria-pressed={showMarkdown} disabled={!base || !!disk || (!readable && !dirty) || composing || paused || cancel || saving}
        onClick={() => setPreview(!showMarkdown)}>
        {showMarkdown ? <CodeXml size={16} /> : <BookOpen size={16} />}
      </IconButton>}
      <HtmlPreview id={id} path={path} disabled={dirty || saving || !connected || paused} />
      {base && <>
        {dirty && <button className="action" disabled={paused || saving} onClick={() => {
          if (latest.current.saving || !latest.current.dirty) return;
          latest.current.cancel = true;
          setCancel(true);
        }}>{t('cancel')}</button>}
        {base.readOnly && <span className="muted">{t('readOnly')}</span>}
        {!disk && !base.readOnly && <IconButton label={t('save')} hint={commandHint('editor', 'save', navigator.platform.startsWith('Mac'))}
          loading={saving} disabled={composing || paused || !connected || !dirty}
          onMouseDown={event => { if (event.button === 0) event.preventDefault(); }} onClick={() => void save()}>
          <Save size={16} />
        </IconButton>}
      </>}
      {!showMarkdown && <>
        <IconButton label={t('editorCommands')} hint="F1" disabled={!base || paused || cancel || composing}
          onClick={() => commands.current?.()}><Keyboard size={16} /></IconButton>
        <IconButton label={t('wordWrap')} aria-pressed={wrapped} onClick={toggle}><WrapText size={16} /></IconButton>
      </>}
      <IconButton label={t('close')} disabled={saving} onClick={close}><X size={16} /></IconButton>
    </div>
    {cancel && <Modal title={t('discardDraft')} description={t('discardHint')} closeLabel={t('close')} onDismiss={() => setCancel(false)}>
      <p className="mb-3 break-all text-sm">{path}</p>
      <div className="flex justify-end gap-2">
        <button className="action" autoFocus onClick={() => setCancel(false)}>{t('keepEditing')}</button>
        <button className="action error" disabled={paused || saving} onClick={discardDraft}>{t('discardDraft')}</button>
      </div>
    </Modal>}
    {disk && <div className="editor-bar conflict-bar">
      <p>{t('diskChanged')}</p>
      <button disabled={composing || paused || saving} className="action" onClick={() => {
        setBase(disk); setText(disk.text); setDisk(undefined); protect(false); setSaveError('');
      }}>{t('useDisk')}</button>
      <button disabled={composing || paused || saving || !connected || !dirty || disk.readOnly} className="action primary" aria-busy={saving} onClick={() => void save(true)}>
        {saving && <Spinner size={14} />}{t('saveReviewed')}
      </button>
    </div>}
    {saveError && saveError !== error && !disk && <p role="alert" className="error p-2 text-sm">{t(saveError)}</p>}
    {error && <p role="alert" className="error p-2 text-sm">{t(error)}
      <IconButton label={t('refresh')} onClick={() => setRetry(n => n + 1)}><RefreshCw size={14} /></IconButton></p>}
    {base ? <Suspense fallback={<Loading label={t('loading')} />}>
      {showMarkdown ? <MarkdownView id={id} path={path} text={text} open={open} /> :
        <CodeEditor project={id} tabs={tabs} openDefinition={openDefinition} models={models} commands={commands} setComposing={composition} metrics={metrics} path={path} jump={jump} text={text} compare={disk?.text} editable={!base.readOnly && !disk?.readOnly && !paused && !cancel && (readable || dirty)} wrap={wrapped} position={position}
          lineHistory={readable && !disk && !paused && !cancel && !saving ? lineHistory : undefined}
          reveal={readable && !disk ? () => reveal(true) : undefined}
          change={value => { latest.current.dirty = value !== base.text; allowAutoSave(autoSave); setText(value); }} save={() => void save()} />}
    </Suspense> : !error && <Loading label={t('loading')} />}
  </div>;
}
