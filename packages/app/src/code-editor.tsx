import { useContext, useEffect, useEffectEvent, useImperativeHandle, useRef } from 'react';
import { useLocale } from '@twist/i18n';
import { editor, languages, KeyCode, KeyMod, MarkerSeverity } from 'monaco-editor/editor';
import 'monaco-editor/features/codicon/register.js';
import 'monaco-editor/editor/contrib/folding/browser/folding.js';
import 'monaco-editor/editor/contrib/semanticTokens/browser/documentSemanticTokens.js';
import { ScriptActions } from './script-panel';
import { scriptFeatures } from './script-folding';
import { scriptDiagnostics } from './script-diagnostics';
import { watchLint } from './editor-lint';
import { editorTheme, editorThemeName } from './editor-theme';
import { watchEditor, type ReportMetrics } from './editor-status';
import { useLineBlame, type LineHistory } from './line-blame';
import type { FileTab } from './file-tabs';
import type { EditorJump, OpenDefinition } from './navigation';
import { definitionLinks } from './definition-links';
import type { EditorModels } from './editor-models';
import type { EditorPosition } from '@twist/types';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import 'monaco-editor/language/json/monaco.contribution.js';
// The lazy JSON mode loads contributions after the first editor has collected its services.
import 'monaco-editor/editor/contrib/codelens/browser/codeLensCache.js';
import 'monaco-editor/editor/contrib/documentSymbols/browser/outlineModel.js';
import 'monaco-editor/editor/contrib/inlayHints/browser/inlayHintsController.js';
import 'monaco-editor/editor/common/services/treeViewsDndService.js';
import 'monaco-editor/editor/contrib/suggest/browser/suggestMemory.js';
import 'monaco-editor/features/find/register.js';
import 'monaco-editor/features/comment/register.js';
import 'monaco-editor/features/linesOperations/register.js';
import 'monaco-editor/features/indentation/register.js';
import 'monaco-editor/features/multicursor/register.js';
import 'monaco-editor/features/cursorUndo/register.js';
import 'monaco-editor/features/lineSelection/register.js';
import 'monaco-editor/features/wordOperations/register.js';
import 'monaco-editor/features/smartSelect/register.js';
import 'monaco-editor/features/gotoLine/register.js';
import 'monaco-editor/features/quickCommand/register.js';
import 'monaco-editor/features/bracketMatching/register.js';
import 'monaco-editor/features/anchorSelect/register.js';
import 'monaco-editor/features/gotoError/register.js';
import 'monaco-editor/features/hover/register.js';
import 'monaco-editor/features/codeAction/register.js';
import 'monaco-editor/features/format/register.js';
import 'monaco-editor/features/clipboard/register.js';
import 'monaco-editor/features/contextmenu/register.js';
import 'monaco-editor/languages/definitions/register.all.js';
import { CommandWorkspace, locationActions } from './context-menu';
import { clearLastEdit, editorCommands } from './editor-commands';
import { jsonQuickFix, languageResolver, registerLanguages } from './editor-language';

globalThis.MonacoEnvironment = {
  getWorker: (_, label) => label === 'json' ? new JsonWorker() : new EditorWorker(),
};

registerLanguages(languages);
editor.defineTheme('twist-dark', editorTheme(true));
editor.defineTheme('twist-light', editorTheme(false));
export const languageFor = languageResolver(languages.getLanguages());

export function watchEditorTheme() {
  const media = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  function theme() {
    editor.setTheme(editorThemeName(root.dataset.theme, media.matches));
  }
  const observer = new MutationObserver(theme);
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  media.addEventListener('change', theme);
  theme();
  return () => {
    observer.disconnect();
    media.removeEventListener('change', theme);
  };
}
editor.addKeybindingRule({
  keybinding: KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyP,
  command: 'editor.action.quickCommand', when: 'editorTextFocus',
});

interface Props {
  project: number;
  models: EditorModels;
  lineHistory?: LineHistory;
  metrics: React.RefObject<ReportMetrics | null>;
  commands: React.RefObject<(() => void) | null>;
  jump?: EditorJump; tabs: FileTab[]; openDefinition: OpenDefinition;
  path: string; text: string; compare?: string; editable: boolean; wrap: boolean;
  change: (text: string) => void; save: () => void;
  setComposing: (active: boolean) => void;
  reveal?: () => void;
  position: React.RefObject<EditorPosition | undefined>;
}

// Keep full selections local to the open tab. Client handoff carries bounded numeric ranges.
const selections = new WeakMap<Props['position'], NonNullable<ReturnType<editor.ICodeEditor['getSelections']>>>();

export default function CodeEditor({ project, tabs, openDefinition, models, metrics, commands, path, jump, text, compare, editable, wrap, change, save, setComposing, position, reveal, lineHistory }: Props) {
  const { t } = useLocale();
  const actions = useContext(ScriptActions);
  const diagnosticsRef = useRef<ReturnType<typeof scriptDiagnostics>>(undefined);
  const workspace = useContext(CommandWorkspace)!;
  const owner = workspace.projects.find(p => p.id === project);
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<editor.IStandaloneCodeEditor | null>(null);
  const diskView = useRef<editor.IStandaloneCodeEditor | null>(null);
  const modelText = useRef(text);
  const original = useRef<editor.ITextModel | null>(null);
  const follow = useEffectEvent(openDefinition);
  const onSave = useEffectEvent(save);
  const onChange = useEffectEvent(change);
  const currentTabs = useEffectEvent(() => tabs);
  const comparing = compare !== undefined;
  useImperativeHandle(commands, () => () => {
    const view = instance.current;
    if (!view || view.inComposition) return;
    view.focus();
    void view.getAction('editor.action.quickCommand')?.run();
  }, []);
  useEffect(() => {
    const stopTheme = watchEditorTheme();
    const language = languageFor(path, text);
    const model = models.take(position, text, language) ?? editor.createModel(text, language);
    // Accepting the disk version replaces the comparison without a model flush.
    if (modelText.current !== text) clearLastEdit(position);
    modelText.current = text;
    const script = scriptFeatures(model, path, !comparing);
    const diagnostics = diagnosticsRef.current = !comparing && script ? scriptDiagnostics(model, path, script, project, currentTabs) : undefined;
    let diskScript: ReturnType<typeof scriptFeatures>;
    const columns = (width: number) => width < 480 ? 30 : width < 760 ? 55 : 90;
    let maxColumn = columns(host.current!.clientWidth);
    const options: editor.IStandaloneEditorConstructionOptions = {
      automaticLayout: true, readOnly: !editable,
      'semanticHighlighting.enabled': true,
      guides: { indentation: true, highlightActiveIndentation: true, bracketPairs: 'active' },
      bracketPairColorization: { enabled: true },
      minimap: { enabled: !comparing, size: 'fit', showSlider: 'always', maxColumn,
        renderCharacters: false, showRegionSectionHeaders: false, showMarkSectionHeaders: false },
      lineNumbers: 'on', lineNumbersMinChars: 3, renderLineHighlight: 'all',
      folding: true, foldingStrategy: 'auto', showFoldingControls: 'always',
      scrollBeyondLastLine: !comparing, fontSize: 13, padding: { top: 10 }, links: false,
    };
    const diff = comparing ? editor.createDiffEditor(host.current!, {
      ...options, originalEditable: false, renderSideBySide: true,
    }) : null;
    if (diff) {
      original.current = editor.createModel(compare!, language);
      diskScript = scriptFeatures(original.current, path, false);
      diskView.current = diff.getOriginalEditor();
      diff.setModel({ original: original.current, modified: model });
    }
    const view = diff?.getModifiedEditor() ?? editor.create(host.current!, { ...options, model });
    instance.current = view;
    const resizeMap = !diff ? view.onDidLayoutChange(({ width }) => {
      if (maxColumn === columns(width)) return;
      maxColumn = columns(width);
      view.updateOptions({ minimap: { maxColumn } });
    }) : undefined;
    if (position.current) {
      const saved = selections.get(position) ?? position.current.selections;
      if (saved?.length) view.setSelections(saved);
      else view.setPosition(position.current);
      view.setScrollPosition({ scrollTop: position.current.top, scrollLeft: position.current.left });
    }
    function remember() {
      const cursor = view.getPosition();
      if (cursor) position.current = { ...cursor, top: view.getScrollTop(), left: view.getScrollLeft(),
        selections: position.current?.selections };
    }
    function rememberSelection() {
      remember();
      if (position.current) position.current.selections = view.getSelections()?.slice(0, 100).map(
        ({ selectionStartLineNumber, selectionStartColumn, positionLineNumber, positionColumn }) =>
          ({ selectionStartLineNumber, selectionStartColumn, positionLineNumber, positionColumn }));
    }
    rememberSelection();
    const stopMetrics = !diff && metrics.current ? watchEditor(view, model, metrics.current, (notify, lint) => {
      const stopLint = diagnostics && owner && script ? watchLint(model, path, owner, script, lint) : undefined;
      function sync() {
        const version = model.getVersionId();
        const markers = editor.getModelMarkers({ resource: model.uri });
        actions?.markers(markers.flatMap(item => (item.owner === 'twist-eslint' || model.getLanguageId() === 'json') &&
          (item.severity === MarkerSeverity.Error || item.severity === MarkerSeverity.Warning) ? [{
          path, lineNumber: item.startLineNumber, column: item.startColumn,
          issue: { source: item.source ?? item.owner, code: typeof item.code === 'string' ? item.code : item.code?.value,
            message: item.message, warning: item.severity === MarkerSeverity.Warning },
        }] : []));
        if (diagnostics) markers.sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);
        notify(([MarkerSeverity.Error, MarkerSeverity.Warning] as const).flatMap(severity => {
          const matches = markers.filter(item => item.severity === severity);
          const first = matches[0];
          if (!first) return [];
          return [{
            kind: severity === MarkerSeverity.Error ? 'markerErrors' as const : 'markerWarnings' as const,
            count: matches.length,
            detail: matches.slice(0, 5).map(item => item.startLineNumber + ':' + item.startColumn + ' ' + item.message).join('\n'),
            open() {
              if (model.isDisposed() || model.getVersionId() !== version || view.inComposition) return;
              const start = { lineNumber: first.startLineNumber, column: first.startColumn };
              view.setPosition(start);
              view.revealPositionInCenter(start);
              view.focus();
            },
          }];
        }));
      }
      sync();
      const subscription = editor.onDidChangeMarkers(resources => {
        if (resources.some(uri => uri.toString() === model.uri.toString())) sync();
      });
      return { dispose() { subscription.dispose(); stopLint?.(); } };
    }) : undefined;
    const cursor = view.onDidChangeCursorSelection(rememberSelection);
    const scroll = view.onDidScrollChange(remember);
    const start = view.onDidCompositionStart(() => setComposing(true));
    const end = view.onDidCompositionEnd(() => setComposing(false));
    const listener = model.onDidChangeContent(event => {
      if (event.isFlush) return;
      modelText.current = model.getValue();
      onChange(modelText.current);
    });
    return () => {
      rememberSelection();
      const ranges = view.getSelections();
      if (ranges) selections.set(position, ranges);
      stopTheme();
      stopMetrics?.();
      resizeMap?.dispose();
      actions?.markers([]);
      diagnostics?.dispose();
      diagnosticsRef.current = undefined;
      script?.dispose();
      diskScript?.dispose();
      cursor.dispose();
      scroll.dispose();
      start.dispose();
      end.dispose();
      if (view.inComposition) setComposing(false);
      listener.dispose();
      (diff ?? view).dispose();
      original.current?.dispose();
      original.current = null;
      instance.current = null;
      diskView.current = null;
      models.release(position, model);
    };
  }, [path, comparing]);
  useEffect(() => { if (actions?.refresh) diagnosticsRef.current?.schedule(); }, [actions?.refresh]);
  const references = useEffectEvent(() => {
    const view = instance.current;
    const point = view?.getPosition();
    if (!point || !view || view.inComposition) return;
    actions?.references({ path, offset: view.getModel()!.getOffsetAt(point) });
  });
  useEffect(() => {
    if (!actions || comparing || !/\.[cm]?[jt]sx?$/i.test(path)) return;
    const command = instance.current!.addAction({
      id: 'twist.references', label: t('findReferences'), contextMenuGroupId: 'navigation',
      keybindings: [KeyMod.Shift | KeyCode.F12], keybindingContext: 'editorTextFocus', run: () => references(),
    });
    return () => command.dispose();
  }, [path, comparing, t, !!actions]);
  useEffect(() => {
    if (comparing || !editable || !/\.[cm]?[jt]sx?$/i.test(path)) return;
    return definitionLinks(instance.current!, project, tabs, path, t('goToDefinition'), follow);
  }, [comparing, editable, path, project, tabs, t]);
  useEffect(() => {
    const locations = locationActions(owner, path, workspace.notify);
    const stop = editorCommands(instance.current!, t, position, comparing ? undefined : onSave, locations);
    const stopOriginal = diskView.current && editorCommands(diskView.current, t, undefined, undefined, locations);
    return () => { stop(); stopOriginal?.(); };
  }, [path, comparing, t, project, owner?.path, owner?.state, owner?.gitBusy, workspace.notify]);
  useEffect(() => {
    // Monaco checks readOnly when the code action provider is registered.
    const view = instance.current!;
    view.updateOptions({ readOnly: !editable, tabFocusMode: !editable });
    if (editable) view.focus();
  }, [editable, comparing]);
  useEffect(() => {
    const view = instance.current!;
    const model = view.getModel()!;
    if (!editable || comparing || model.getLanguageId() !== 'json') return;
    // Diagnostics can outlive an edit until the worker validates the next version.
    let version = model.getVersionId();
    const markers = editor.onDidChangeMarkers(resources => {
      if (!model.isDisposed() && resources.some(uri => uri.toString() === model.uri.toString())) {
        version = model.getVersionId();
      }
    });
    const fix = jsonQuickFix(model, t('removeTrailingComma'), () => version === model.getVersionId() && !view.inComposition);
    const provider = languages.registerCodeActionProvider('json', fix, { providedCodeActionKinds: ['quickfix'] });
    return () => { provider.dispose(); markers.dispose(); };
  }, [path, comparing, editable, t]);
  useEffect(() => {
    const wordWrap = wrap ? 'on' : 'off';
    instance.current!.updateOptions({ wordWrap });
    diskView.current?.updateOptions({ wordWrap });
  }, [wrap, comparing]);
  useEffect(() => {
    const view = instance.current!;
    const model = view.getModel()!;
    if (text !== modelText.current) {
      modelText.current = text;
      const state = view.saveViewState();
      model.setValue(text);
      if (state) view.restoreViewState(state);
    }
  }, [text]);
  useEffect(() => {
    if (!jump) return;
    const view = instance.current!;
    if ('top' in jump) {
      if (jump.selections?.length) view.setSelections(jump.selections);
      else view.setPosition(jump);
      view.setScrollPosition({ scrollTop: jump.top, scrollLeft: jump.left });
      view.focus();
      return;
    }
    if (!jump.endLine || !jump.endColumn) {
      const model = view.getModel()!;
      const point = model.validatePosition(jump);
      let lineNumber = point.lineNumber;
      if (jump.match) {
        // Nearby edits can move the selected patch line. Bound the lookup even for large files.
        search: for (let offset = 0; offset <= 200; offset++) {
          for (const line of [point.lineNumber + offset, point.lineNumber - offset]) {
            if (line >= 1 && line <= model.getLineCount() && model.getLineLength(line) === jump.match.length &&
              model.getLineContent(line) === jump.match) {
              lineNumber = line;
              break search;
            }
          }
        }
      }
      const target = { lineNumber, column: point.column };
      view.setPosition(target);
      view.revealPositionInCenter(target);
      return;
    }
    const range = { startLineNumber: jump.lineNumber, startColumn: jump.column,
      endLineNumber: jump.endLine, endColumn: jump.endColumn };
    view.setSelection(range);
    view.revealPositionInCenter(jump);
    if (jump.lineNumber === jump.endLine && jump.column === jump.endColumn) {
      const marker = view.createDecorationsCollection([{ range, options: { beforeContentClassName: 'search-zero' } }]);
      const cursor = view.onDidChangeCursorPosition(() => marker.clear());
      return () => { cursor.dispose(); marker.clear(); };
    }
  }, [jump, comparing]);
  useEffect(() => {
    if (compare !== undefined && original.current?.getValue() !== compare) original.current?.setValue(compare);
  }, [compare]);
  const hint = useLineBlame(instance, project, path, lineHistory);
  return <><div className="monaco-host" ref={host} onKeyDownCapture={event => {
    // Keep Save Page out of previews and conflict views without intercepting other inputs.
    if (event.code === 'KeyS' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey &&
      (instance.current?.hasTextFocus() || diskView.current?.hasTextFocus())) event.preventDefault();
    // Leave composing keystrokes to the input method before Monaco dispatches shortcuts.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
      instance.current?.inComposition || diskView.current?.inComposition) {
      if (event.code === 'KeyP' && (event.metaKey || event.ctrlKey)) event.preventDefault();
      event.stopPropagation();
    }
  }} onMouseDownCapture={event => {
    // A secondary click can blur the input and end composition before contextmenu fires.
    if ((event.button === 2 || (event.ctrlKey && navigator.platform.startsWith('Mac'))) &&
      (instance.current?.inComposition || diskView.current?.inComposition)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }} onContextMenuCapture={event => {
    if (instance.current?.inComposition || diskView.current?.inComposition) {
      event.preventDefault();
      event.stopPropagation();
    }
  }} onPointerDownCapture={event => {
    if (event.isPrimary && event.button === 0) reveal?.();
  }} />{hint}</>;
}
