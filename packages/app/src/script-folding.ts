import { languages, type editor } from 'monaco-editor/editor';
import FoldingWorker from './folding-worker.ts?worker';
import { scriptTokens } from './script-tokens';
import type { ScriptIssue } from './script-issues';

const analysisLimit = 2 * 1024 * 1024;

interface Analysis {
  syntax: ScriptIssue[];
  spans: [number, number][] | null;
  tokens: Uint32Array | null;
}

export function scriptFeatures(model: editor.ITextModel, path: string, folding: boolean) {
  const language = model.getLanguageId();
  if (language !== 'javascript' && language !== 'typescript') return;
  const name = '/file.' + path.split('.').pop()?.toLowerCase();
  let worker: Worker | undefined;
  let busy = false;
  let pending: { version: number; result: Promise<Analysis | null>; finish: (data: Analysis | null) => void } | undefined;

  function request() {
    if (!pending || busy) return;
    if (model.isDisposed() || pending.version !== model.getVersionId()) {
      pending.finish(null);
      pending = undefined;
      return;
    }
    const text = model.getValue();
    // Monaco counts UTF-16 code units. Check the UTF-8 size only near the byte limit.
    if (text.length * 3 > analysisLimit && new TextEncoder().encode(text).byteLength > analysisLimit) {
      pending.finish(null);
      return;
    }
    const thread = worker ??= new FoldingWorker();
    busy = true;
    thread.onmessage = ({ data }) => {
      busy = false;
      if (!pending) return;
      // While a large script is being parsed, keep only the newest request.
      if (data.version !== pending.version) return request();
      pending.finish(!model.isDisposed() && model.getVersionId() === data.version ? data : null);
    };
    thread.onerror = () => {
      thread.terminate();
      worker = undefined;
      busy = false;
      pending?.finish(null);
      pending = undefined;
    };
    thread.postMessage({ name, version: pending.version, text, folding });
  }

  // Requests for folding and colors can arrive in either order. Share one snapshot per model version.
  function analyze(candidate: editor.ITextModel) {
    if (candidate !== model || model.isDisposed() || model.getValueLength() > analysisLimit) return null;
    const version = model.getVersionId();
    if (pending?.version === version) return pending.result;
    pending?.finish(null);
    let resolve!: (data: Analysis | null) => void;
    const result = new Promise<Analysis | null>(finish => { resolve = finish; });
    pending = { version, result, finish: resolve };
    request();
    return result;
  }

  const colors = languages.registerDocumentSemanticTokensProvider(language, {
    getLegend: () => ({ tokenTypes: [...scriptTokens], tokenModifiers: [] }),
    async provideDocumentSemanticTokens(candidate, _, token) {
      if (token.isCancellationRequested) return null;
      const data = (await analyze(candidate))?.tokens;
      return data && !token.isCancellationRequested ? { data } : null;
    },
    releaseDocumentSemanticTokens() {},
  });
  const provider = folding && languages.registerFoldingRangeProvider(language, {
    async provideFoldingRanges(candidate, _, token) {
      if (token.isCancellationRequested) return null;
      const spans = (await analyze(candidate))?.spans;
      if (!spans || token.isCancellationRequested) return null;
      const ranges: languages.FoldingRange[] = [];
      for (const [from, to] of spans) {
        const start = model.getPositionAt(from).lineNumber;
        const end = model.getPositionAt(to).lineNumber;
        if (end <= start) continue;
        // Leave a shared closing/opening line visible for the next block.
        const previous = ranges.at(-1);
        if (previous?.end === start && previous.start < start) {
          if (--previous.end === previous.start) ranges.pop();
        }
        ranges.push({ start, end });
      }
      return ranges;
    },
  });
  return { analyze, dispose() {
    pending?.finish(null);
    pending = undefined;
    worker?.terminate();
    colors.dispose();
    if (provider) provider.dispose();
  } };
}
