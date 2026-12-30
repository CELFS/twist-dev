import { useLayoutEffect, useRef } from 'react';
import type { Terminal } from '@xterm/xterm';
import type { terminalCommands } from '@twist/core';
import { useLocale } from '@twist/i18n';
import { ChevronDown, ChevronRight } from 'lucide-react';

type Commands = ReturnType<typeof terminalCommands>;
type Entry = NonNullable<ReturnType<Commands['add']>>;
export type HistoryView = {
  rows: { command: string; output: string; failed: boolean }[];
  folded: number;
};

function outputLength(terminal: Terminal, { output, end, tail }: Entry) {
  const { cols } = terminal;
  if (!tail) return (end.line - output.line) * cols;
  const buffer = terminal.buffer.normal;
  let row = end.line - 1;
  while (row > output.line && buffer.getLine(row)?.isWrapped) row--;
  let cells = tail;
  while (row < end.line && cells >= cols) {
    const pad = buffer.getLine(row + 1)?.getCell(0)?.getWidth() === 2 && !buffer.getLine(row)?.getCell(cols - 1)?.getChars();
    cells -= cols - Number(pad);
    row++;
  }
  return Math.min((end.line - output.line) * cols, (row - output.line) * cols + cells);
}

function text(terminal: Terminal, start: number, end: number, length = (end - start) * terminal.cols) {
  const buffer = terminal.buffer.normal;
  const lines: string[] = [];
  for (let row = start; row < end && length > 0; row++) {
    const line = buffer.getLine(row)!;
    if (row > start && !line.isWrapped) lines.push('\n');
    const next = buffer.getLine(row + 1);
    const wrap = row + 1 < end && next?.isWrapped;
    const pad = wrap && !line.getCell(terminal.cols - 1)?.getChars() && next.getCell(0)?.getWidth() === 2;
    lines.push(line.translateToString(!wrap, 0, Math.min(length, terminal.cols - Number(!!pad))));
    length -= terminal.cols;
  }
  return lines.join('');
}

export function commandActions(terminal: Terminal, commands: Commands, y: number | undefined,
  copy: (text: string) => void, show: (view: HistoryView) => void) {
  const buffer = terminal.buffer.active;
  const rect = terminal.element!.querySelector('.xterm-screen')!.getBoundingClientRect();
  const row = y === undefined ? terminal.getSelectionPosition()?.start.y ?? buffer.baseY + buffer.cursorY :
    buffer.viewportY + Math.floor((y - rect.top) * terminal.rows / rect.height);
  const entries = buffer.type === 'normal' ? [...commands.entries] : [];
  const current = entries.find(item => item.start.line <= row && row < item.end.line);
  const previous = entries.findLast(item => item.end.line <= row);
  const next = entries.find(item => item.start.line > row);
  const failed = entries.findLast(item => item.failed && item.start.line <= row);
  const output = current && current.output.line < current.end.line ? current : undefined;
  function action(item: Entry | undefined, run: (entry: Entry) => void) {
    return !!item && (() => {
      if (terminal.buffer.active.type === 'normal' && commands.entries.has(item) &&
        item.start.line < item.output.line && item.output.line <= item.end.line) run(item);
    });
  }
  function jump(item: Entry) {
    terminal.scrollToLine(item.start.line);
    terminal.selectLines(item.start.line, item.output.line - 1);
  }
  return {
    previousCommand: action(previous, jump),
    nextCommand: action(next, jump),
    failedCommand: action(failed, jump),
    selectCommandOutput: action(output, item => terminal.select(0, item.output.line, outputLength(terminal, item))),
    copyCommandOutput: action(output, item => copy(text(terminal, item.output.line, item.end.line, outputLength(terminal, item)))),
    foldCommandOutput: action(output, item => {
      const rows = [...commands.entries];
      show({ folded: rows.indexOf(item), rows: rows.map(entry => ({
        command: text(terminal, entry.start.line, entry.output.line),
        output: text(terminal, entry.output.line, entry.end.line, outputLength(terminal, entry)), failed: entry.failed,
      })) });
    }),
  };
}

// A frozen view keeps the live xterm mounted, even while more output arrives.
export function TerminalHistory({ view, close }: { view: HistoryView; close(): void }) {
  const { t } = useLocale();
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = list.current!.children[view.folded] as HTMLElement;
    list.current!.scrollTop = target.offsetTop;
    target.querySelector('summary')?.focus({ preventScroll: true });
  }, [view]);
  return <div className="terminal-history" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); close(); }
  }}>
    <div className="flex items-center justify-between gap-1">
      <span className="truncate">{t('commandHistory')} · {t('readOnly')}</span>
      <button type="button" className="action shrink-0" onClick={close}>{t('liveTerminal')}</button>
    </div>
    <div className="relative overflow-auto custom-scrollbar" ref={list}>
      {view.rows.map(({ command, output, failed }, index) =>
        <HistoryRow key={index} command={command} output={output} failed={failed} folded={view.folded === index} />)}
    </div>
  </div>;
}

function HistoryRow({ command, output, failed, folded }: HistoryView['rows'][number] & { folded: boolean }) {
  const { t } = useLocale();
  return <details open={!folded}>
    <summary>
      <span className="icon-button" aria-hidden><ChevronRight size={14} /><ChevronDown size={14} /></span>
      <span>{failed && <strong className="error">{t('commandFailed')} · </strong>}{command}</span>
    </summary>
    <pre>{output}</pre>
  </details>;
}
