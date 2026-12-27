import { useImperativeHandle, useState } from 'react';
import type { editor } from 'monaco-editor/editor';
import { useLocale } from '@twist/i18n';

interface Metrics { line: number; column: number; selected: boolean; count: number }
export type ReportMetrics = (metrics?: Metrics) => void;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function characters(text: string) {
  if (/^[\x00-\x7f\u3400-\u9fff]*$/.test(text)) return text.length;
  let count = 0;
  for (const _ of graphemes.segment(text)) count++;
  return count;
}

export function watchEditor(view: editor.ICodeEditor, model: editor.ITextModel, report: ReportMetrics) {
  let frame = 0;
  let lastLine = 0, lastVersion = 0, length = 0;
  function read() {
    frame = 0;
    const cursor = view.getPosition();
    if (!cursor) return report();
    const { lineNumber: line, column } = cursor;
    const ranges = view.getSelections()?.filter(range => !range.isEmpty()) ?? [];
    const selected = ranges.length > 0;
    if (!selected && (lastLine !== line || lastVersion !== model.getVersionId())) {
      length = characters(model.getLineContent(line));
      lastLine = line;
      lastVersion = model.getVersionId();
    }
    const count = selected ? ranges.reduce((total, range) =>
      total + characters(model.getValueInRange(range).replaceAll('\r\n', '\n')), 0) : length;
    report({ line, column, selected, count });
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(read);
  }
  const selection = view.onDidChangeCursorSelection(schedule);
  const content = model.onDidChangeContent(schedule);
  schedule();
  return () => {
    selection.dispose();
    content.dispose();
    cancelAnimationFrame(frame);
    report();
  };
}

export function EditorStatus({ report }: { report: React.RefObject<ReportMetrics | null> }) {
  const { t } = useLocale();
  const [metrics, update] = useState<Metrics>();
  useImperativeHandle(report, () => update, []);
  if (!metrics) return null;
  const label = t(metrics.selected ? 'editorSelection' : 'editorLine', { ...metrics });
  return <span className="muted truncate tabular-nums" title={label}>{label}</span>;
}
