import { editor, MarkerSeverity } from 'monaco-editor/editor';
import { watchProject } from '@twist/client';
import type { FileTab } from './file-tabs';
import { serveScripts } from './script-channel';
import { scriptReader } from './script-reader';
import type { scriptFeatures } from './script-folding';
import type { ScriptIssue } from './script-issues';
import TypeWorker from './type-worker.ts?worker';

type Script = NonNullable<ReturnType<typeof scriptFeatures>>;

function markers(model: editor.ITextModel, issues: ScriptIssue[]): editor.IMarkerData[] {
  return issues.map(({ start, length, warning, message, code }) => {
    const from = model.getPositionAt(start);
    const to = model.getPositionAt(start + length);
    return {
      severity: warning ? MarkerSeverity.Warning : MarkerSeverity.Error, message, code, source: 'ts',
      startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column,
    };
  });
}

export function scriptDiagnostics(model: editor.ITextModel, path: string, script: Script, project: number, tabs: () => FileTab[]) {
  if (!/\.[jt]sx?$/i.test(path)) return;
  let timer: number;
  let active: AbortController | undefined;
  function clear() {
    clearTimeout(timer);
    active?.abort();
    if (model.isDisposed()) return;
    editor.setModelMarkers(model, 'twist-syntax', []);
    editor.setModelMarkers(model, 'twist-types', []);
  }
  function schedule() {
    clear();
    const version = model.getVersionId();
    timer = window.setTimeout(async () => {
      const request = active = new AbortController();
      const { signal } = request;
      const current = () => !signal.aborted && !model.isDisposed() && model.getVersionId() === version;
      // Reuse the folding worker's size check, parse and UTF-16 snapshot.
      const analysis = await script.analyze(model);
      if (!analysis || !current()) return;
      editor.setModelMarkers(model, 'twist-syntax', markers(model, analysis.syntax));
      const worker = new TypeWorker();
      const port = serveScripts(scriptReader(project, tabs(), signal, /\.jsx?$/i.test(path) ? 'readScript' : 'read'), signal);
      signal.addEventListener('abort', () => worker.terminate(), { once: true });
      worker.onmessage = ({ data }: MessageEvent<ScriptIssue[] | null>) => {
        if (data && current()) editor.setModelMarkers(model, 'twist-types', markers(model, data));
        request.abort();
      };
      worker.onerror = () => request.abort();
      worker.postMessage({ path, text: model.getValue(), port }, [port]);
    }, 250);
  }
  const change = model.onDidChangeContent(schedule);
  const stop = watchProject(project, schedule);
  window.addEventListener('focus', schedule);
  schedule();
  return { schedule, dispose() {
    window.removeEventListener('focus', schedule);
    stop();
    change.dispose();
    clear();
  } };
}
