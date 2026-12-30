import { editor, KeyCode, Range, type IPosition } from 'monaco-editor/editor';
import ScriptWorker from './folding-worker.ts?worker';
import { serveScripts } from './script-channel';
import { scriptReader } from './script-reader';
import type { Definition } from './script-definition';
import type { FileTab } from './file-tabs';
import type { OpenDefinition } from './navigation';

export function definitionLinks(view: editor.IStandaloneCodeEditor, project: number, tabs: FileTab[],
  path: string, label: string, open: OpenDefinition) {
  const model = view.getModel()!;
  const host = view.getDomNode()!;
  const marks = view.createDecorationsCollection();
  const mac = navigator.platform.startsWith('Mac');
  const modified = (event: KeyboardEvent | MouseEvent) =>
    !event.altKey && !event.shiftKey && (mac ? event.metaKey : event.ctrlKey);
  let pointer: IPosition | undefined;
  let hover: Range | undefined;
  let timer: number | undefined;
  let stop: (() => void) | undefined;
  let jumping = false;

  function clear() {
    window.clearTimeout(timer);
    stop?.();
    stop = undefined;
    hover = undefined;
    jumping = false;
    marks.clear();
  }
  function lookup(point: IPosition, jump: boolean) {
    if (view.inComposition || model.isDisposed()) return;
    const worker = new ScriptWorker();
    const request = new AbortController();
    const port = serveScripts(scriptReader(project, tabs, request.signal, 'read'), request.signal);
    const version = model.getVersionId();
    const finish = () => { request.abort(); worker.terminate(); };
    stop = finish;
    worker.onerror = clear;
    worker.onmessage = ({ data }: MessageEvent<Definition | undefined>) => {
      if (request.signal.aborted) return;
      finish();
      stop = undefined;
      jumping = false;
      if (!data || view.inComposition || model.isDisposed() || model.getVersionId() !== version) return;
      if (jump) {
        open(data.path, { lineNumber: data.lineNumber, column: data.column });
        return;
      }
      hover = Range.fromPositions(model.getPositionAt(data.start), model.getPositionAt(data.end));
      marks.set([{ range: hover, options: { inlineClassName: 'script-link' } }]);
    };
    worker.postMessage({ name: path, text: model.getValue(), offset: model.getOffsetAt(point), port }, [port]);
  }
  function preview(event: KeyboardEvent | MouseEvent) {
    if (jumping) return;
    const point = pointer;
    if (!point || !modified(event) || view.inComposition) return clear();
    if (hover?.containsPosition(point)) return;
    clear();
    const word = model.getWordAtPosition(point);
    hover = word ? new Range(point.lineNumber, word.startColumn, point.lineNumber, word.endColumn) :
      Range.fromPositions(point);
    timer = window.setTimeout(() => lookup(point, false), 100);
  }
  function go(point: IPosition) {
    clear();
    jumping = true;
    lookup(point, true);
  }
  function down(event: MouseEvent) {
    if (event.button !== 0 || !modified(event) || view.inComposition) return;
    const target = view.getTargetAtClientPoint(event.clientX, event.clientY);
    if (target?.type !== editor.MouseTargetType.CONTENT_TEXT) return;
    // Capture before Monaco changes the source selection.
    event.preventDefault();
    event.stopPropagation();
    go(target.position);
  }
  function leave() {
    pointer = undefined;
    if (!jumping) clear();
  }
  const listeners = [
    view.onMouseMove(({ event, target }) => {
      pointer = target.type === editor.MouseTargetType.CONTENT_TEXT ? target.position : undefined;
      preview(event.browserEvent);
    }),
    view.onMouseLeave(leave),
    view.onDidScrollChange(leave),
    view.onDidChangeModelContent(clear),
    view.onDidCompositionStart(clear),
    view.addAction({
      id: 'twist.definition', label, keybindings: [KeyCode.F12], keybindingContext: 'editorTextFocus',
      run: () => {
        const point = view.getPosition();
        if (point && !view.inComposition) go(point);
      },
    }),
  ];
  host.addEventListener('mousedown', down, true);
  window.addEventListener('keydown', preview);
  window.addEventListener('keyup', preview);
  window.addEventListener('blur', leave);
  return () => {
    clear();
    listeners.forEach(item => item.dispose());
    host.removeEventListener('mousedown', down, true);
    window.removeEventListener('keydown', preview);
    window.removeEventListener('keyup', preview);
    window.removeEventListener('blur', leave);
  };
}
