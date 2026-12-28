import type { Terminal } from '@xterm/xterm';

export function terminalText(terminal: Terminal) {
  if (terminal.hasSelection()) return terminal.getSelection();
  const buffer = terminal.buffer.active;
  const text = [];
  for (let row = 0; row < buffer.length; row++) {
    const line = buffer.getLine(row)!;
    if (row && !line.isWrapped) text.push('\n');
    text.push(line.translateToString(!buffer.getLine(row + 1)?.isWrapped));
  }
  return text.join('').trimEnd();
}

// A wrapped line may span several rows. Convert UTF-16 offsets back to cell positions
// only for the chosen match, accounting for wide glyphs and combining marks.
export function findOutput(terminal: Terminal, query: string, index: number) {
  const buffer = terminal.buffer.active;
  terminal.clearSelection();
  if (!query) return 0;
  const needle = query.toLowerCase();
  let count = 0;
  let match: { row: number; offset: number } | undefined;
  let firstMatch: typeof match;
  for (let row = 0; row < buffer.length; row++) {
    const start = row;
    let text = '';
    while (buffer.getLine(row + 1)?.isWrapped) text += buffer.getLine(row++)!.translateToString();
    text += buffer.getLine(row)!.translateToString(true);
    const line = text.toLowerCase();
    for (let offset = line.indexOf(needle); offset >= 0; offset = line.indexOf(needle, offset + needle.length)) {
      firstMatch ??= { row: start, offset };
      if (count === index) match = { row: start, offset };
      if (index < 0) {
        match ??= { row: start, offset };
        match.row = start;
        match.offset = offset;
      }
      count++;
    }
  }
  match ??= firstMatch;
  if (!match) return 0;
  let offset = 0;
  let first: number | undefined;
  for (let row = match.row; row < buffer.length; row++) {
    const line = buffer.getLine(row)!;
    for (let col = 0; col < terminal.cols; col++) {
      const cell = line.getCell(col)!;
      if (!cell.getWidth()) continue;
      offset += (cell.getChars() || ' ').toLowerCase().length;
      const at = row * terminal.cols + col;
      if (offset > match.offset) first ??= at;
      if (first !== undefined && offset >= match.offset + needle.length) {
        const top = Math.floor(first / terminal.cols);
        terminal.scrollToLine(Math.max(0, top - Math.floor(terminal.rows / 2)));
        terminal.select(first % terminal.cols, top, at + cell.getWidth() - first);
        return count;
      }
    }
  }
  return 0;
}
