import { useImperativeHandle, useState } from 'react';
import { CircleX, TriangleAlert } from 'lucide-react';
import type { editor } from 'monaco-editor/editor';
import { useLocale } from '@twist/i18n';
import type { LintStatus } from './editor-lint';
import { LintIndicator } from './lint-status';

interface Diagnostic {
  kind: 'markerErrors' | 'markerWarnings';
  count: number;
  detail: string;
  open: () => void;
}
interface Metrics { line: number; column: number; selected: boolean; count: number; cursors: number; issues?: Diagnostic[]; lint?: LintStatus }
export type ReportMetrics = (metrics?: Metrics) => void;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function characters(text: string) {
  if (/^[\x00-\x7f\u3400-\u9fff]*$/.test(text)) return text.length;
  let count = 0;
  for (const _ of graphemes.segment(text)) count++;
  return count;
}

export function watchEditor(view: editor.ICodeEditor, model: editor.ITextModel, report: ReportMetrics,
  observe?: (notify: (issues: Diagnostic[]) => void, lint: (status?: LintStatus) => void) => { dispose: () => void }) {
  let issues: Diagnostic[] | undefined;
  let lint: LintStatus | undefined;
  let frame = 0;
  let lastLine = 0, lastVersion = 0, length = 0;
  function read() {
    frame = 0;
    const cursor = view.getPosition();
    if (!cursor) return report();
    const { lineNumber: line, column } = cursor;
    const selections = view.getSelections() ?? [];
    const ranges = selections.filter(range => !range.isEmpty());
    const selected = ranges.length > 0;
    if (!selected && (lastLine !== line || lastVersion !== model.getVersionId())) {
      length = characters(model.getLineContent(line));
      lastLine = line;
      lastVersion = model.getVersionId();
    }
    const count = selected ? ranges.reduce((total, range) =>
      total + characters(model.getValueInRange(range).replaceAll('\r\n', '\n')), 0) : length;
    report({ line, column, selected, count, cursors: selections.length, issues, lint });
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(read);
  }
  const markers = observe?.(list => { issues = list; schedule(); }, status => { lint = status; schedule(); });
  const selection = view.onDidChangeCursorSelection(schedule);
  const content = model.onDidChangeContent(schedule);
  schedule();
  return () => {
    markers?.dispose();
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
  const { issues, lint, cursors, ...position } = metrics;
  const location = t(metrics.selected ? 'editorSelection' : 'editorLine', position);
  const label = cursors > 1 ? t('editorCursors', { count: cursors, location }) : location;
  return <>
    {issues?.map(issue => {
      const Icon = issue.kind === 'markerErrors' ? CircleX : TriangleAlert;
      const title = t(issue.kind, { count: issue.count }) + '\n' + issue.detail;
      return <button key={issue.kind} className="status-action shrink-0" title={title} aria-label={title} onClick={issue.open}>
        <Icon size={14} aria-hidden />{issue.count}
      </button>;
    })}
    {lint && <LintIndicator status={lint} />}
    <span className="muted truncate tabular-nums" title={label}>{label}</span>
  </>;
}
