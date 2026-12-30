import type { TerminalDirectory } from '@twist/types';

interface Marker {
  line: number;
  dispose(): void;
  onDispose(listener: () => void): unknown;
}

// Both xterm buffers move markers during reflow and dispose them on scrollback trim.
// Snapshots use rows relative to the first retained line, live changes relative to the cursor.
export function terminalDirectories(terminal: {
  buffer: { normal: { baseY: number; cursorY: number } };
  registerMarker(offset: number): Marker | undefined;
}, initial = '') {
  const marks = new Map<Marker, string>();
  const buffer = () => terminal.buffer.normal;
  const cursor = () => buffer().baseY + buffer().cursorY;
  let first = initial;
  let last: Marker | undefined;
  function add(row: number, path: string) {
    // Multiple directory changes in one command may produce no intervening output.
    if (last?.line === row) {
      marks.set(last, path);
      return last;
    }
    const marker = terminal.registerMarker(row - cursor());
    if (!marker) return;
    last = marker;
    marks.set(marker, path);
    marker.onDispose(() => {
      if (marks.keys().next().value === marker) first = marks.get(marker)!;
      if (last === marker) last = undefined;
      marks.delete(marker);
    });
    return marker;
  }
  function at(row: number) {
    let path = first;
    for (const [marker, value] of marks) {
      if (marker.line > row) break;
      path = value;
    }
    return path;
  }
  return {
    add, at, cursor,
    snapshot(start: number, end = Infinity) {
      const result: TerminalDirectory[] = [[0, at(start)]];
      for (const [marker, path] of marks) {
        if (marker.line > start && marker.line <= end) result.push([marker.line - start, path]);
      }
      return result;
    },
    restore(entries?: TerminalDirectory[]) {
      for (const marker of marks.keys()) marker.dispose();
      first = entries?.[0]?.[1] ?? initial;
      for (const [row, path] of entries ?? []) if (row > 0) add(row, path);
    },
  };
}
