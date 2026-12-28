import { typescript as ts } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';

// Only the current buffer is available to the syntax service. No project or library resolution.
function ranges(name: string, text: string) {
  const snapshot = ts.ScriptSnapshot.fromString(text);
  const service = ts.createLanguageService({
    getCompilationSettings: () => ({ allowJs: true, noLib: true, noResolve: true, jsx: ts.JsxEmit.Preserve }),
    getScriptFileNames: () => [name],
    getScriptSnapshot: path => path === name ? snapshot : undefined,
    getScriptVersion: () => '1',
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '',
    fileExists: path => path === name,
    readFile: () => undefined,
  }, undefined, ts.LanguageServiceMode.Syntactic);
  try {
    const spans: [number, number][] = [];
    for (const { kind, textSpan } of service.getOutliningSpans(name)) {
      if (kind !== ts.OutliningSpanKind.Code) continue;
      const { start, length } = textSpan;
      const end = start + length;
      if (text[end - 1] !== '}' && text[end - 1] !== ']') continue;
      if (/[\r\n]/.test(text.slice(start, end))) spans.push([start, end]);
    }
    return spans;
  } finally { service.dispose(); }
}

self.onmessage = ({ data }) => {
  const { version, name, text } = data;
  try { self.postMessage({ version, spans: ranges(name, text) }); }
  catch { self.postMessage({ version, spans: null }); }
};
