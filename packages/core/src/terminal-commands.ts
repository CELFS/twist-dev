import type { TerminalCommand } from '@twist/types';

interface Marker {
  line: number;
  isDisposed: boolean;
  dispose(): void;
  onDispose(listener: () => void): unknown;
}

// Inclusive prompt and output starts, exclusive end. Never keep a partial command
// when reflow or scrollback trimming removes one of its boundaries.
export function terminalCommands(terminal: {
  buffer: { normal: { baseY: number; cursorY: number; length: number } };
  registerMarker(offset: number): Marker | undefined;
}) {
  const entries = new Set<{ start: Marker; output: Marker; end: Marker; failed: boolean; tail: number | null | undefined }>();
  function add([a, b, c, failed, tail]: TerminalCommand, origin = 0) {
    const buffer = terminal.buffer.normal;
    if (a + origin < 0 || a >= b || b > c || c + origin >= buffer.length) return;
    const offset = origin - buffer.baseY - buffer.cursorY;
    const start = terminal.registerMarker(a + offset);
    const output = terminal.registerMarker(b + offset);
    const end = terminal.registerMarker(c + offset);
    if (!start || !output || !end) {
      start?.dispose();
      output?.dispose();
      end?.dispose();
      return;
    }
    const entry = { start, output, end, failed, tail };
    entries.add(entry);
    function remove() {
      if (!entries.delete(entry)) return;
      start!.dispose();
      output!.dispose();
      end!.dispose();
    }
    start.onDispose(remove);
    output.onDispose(remove);
    end.onDispose(remove);
    return entry;
  }
  function snapshot(first = 0, last = Infinity) {
    const rows: TerminalCommand[] = [];
    for (const { start, output, end, failed, tail } of entries) {
      if (start.line >= first && start.line < output.line && output.line <= end.line && end.line <= last) {
        rows.push([start.line - first, output.line - first, end.line - first, failed, tail]);
      }
    }
    return rows;
  }
  function clear() {
    for (const entry of entries) entry.start.dispose();
  }
  return { entries, add, snapshot, clear };
}
