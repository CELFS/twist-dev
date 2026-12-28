import { languages, type editor } from 'monaco-editor/editor';
import FoldingWorker from './folding-worker.ts?worker';

export function scriptFolding(model: editor.ITextModel, path: string) {
  let worker: Worker | undefined;
  let finish: ((value: languages.FoldingRange[] | null) => void) | undefined;
  const name = '/file.' + path.split('.').pop()?.toLowerCase();
  const provider = languages.registerFoldingRangeProvider(model.getLanguageId(), {
    provideFoldingRanges(candidate, _, token) {
      if (candidate !== model || token.isCancellationRequested || model.getValueLength() > 2 * 1024 * 1024) return null;
      finish?.(null);
      const version = model.getVersionId();
      const thread = worker ??= new FoldingWorker();
      return new Promise<languages.FoldingRange[] | null>(resolve => {
        const cancellation = token.onCancellationRequested(() => finish?.(null));
        finish = result => {
          cancellation.dispose();
          finish = undefined;
          resolve(result);
        };
        thread.onmessage = ({ data }) => {
          if (data.version !== version || !finish) return;
          if (!data.spans || model.isDisposed() || model.getVersionId() !== version) return finish(null);
          const ranges: languages.FoldingRange[] = [];
          for (const [from, to] of data.spans) {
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
          finish(ranges);
        };
        thread.onerror = () => { thread.terminate(); worker = undefined; finish?.(null); };
        thread.postMessage({ name, version, text: model.getValue() });
      });
    },
  });
  return { dispose() { finish?.(null); worker?.terminate(); provider.dispose(); } };
}
