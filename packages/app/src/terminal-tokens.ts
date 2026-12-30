import type { IBufferRange, Terminal } from '@xterm/xterm';
import type { TerminalPath } from './terminal-paths';

export type Token = { text: string; range: IBufferRange } & ({ href: string } | { file: TerminalPath });

const pairs = new Map([[')', '('], [']', '['], ['}', '{']]);

function trim(value: string) {
  const balance = new Map<string, number>();
  for (const [end, start] of pairs) balance.set(end, value.split(end).length - value.split(start).length);
  let end = value.length;
  while (end) {
    const char = value[end - 1]!;
    const extra = balance.get(char) ?? 0;
    if (extra > 0) balance.set(char, extra - 1);
    else if (!/[.,;:!?，。；：！？、…）】》]/.test(char)) break;
    end--;
  }
  return value.slice(0, end);
}

function parse(text: string) {
  if (/^https?:\/\//i.test(text)) {
    if (!/^https?:\/\/[^/\\?#]/i.test(text) || text.includes('\\')) return;
    const url = URL.parse(text);
    if (url && !url.username && !url.password) return { href: url.href };
    return;
  }
  const suffix = /:(\d+)(?::(\d+))?$/.exec(text);
  const path = text.slice(0, suffix?.index ?? text.length);
  const point = suffix ? { lineNumber: Number(suffix[1]), column: Number(suffix[2] ?? 1) } : undefined;
  if (point && (!Number.isSafeInteger(point.lineNumber) || !Number.isSafeInteger(point.column) ||
    point.lineNumber < 1 || point.column < 1)) return;
  const local = path.replace(/^[a-z]:(?=[\\/])/i, '');
  const tail = local.replace(/^(?:\.\.?[\\/])+/, '');
  if (!local || /[:?#]|[\\/]{2}|^[~$-]/.test(local) || /[\\/]\.\.?(?:[\\/]|$)/.test(tail) ||
    (!point && !/[\\/]|\.[\p{L}\d_-]+$/u.test(local))) return;
  return { file: { path, point } };
}

// xterm reports one-based inclusive cell bounds. UTF-16 indices alone lose wide and combined glyphs.
export function terminalTokens(terminal: Terminal, row: number): Token[] {
  const buffer = terminal.buffer.active;
  const cols = terminal.cols;
  let start = row - 1, end = start;
  // A continuous stream without newlines can fill the entire scrollback. Bound work to this vicinity.
  const limit = Math.ceil(16384 / cols);
  while (row - 1 - start < limit && start > 0 && buffer.getLine(start)?.isWrapped) start--;
  while (end - row + 1 < limit && buffer.getLine(end + 1)?.isWrapped) end++;
  let text = '';
  const positions: number[] = [];
  const cell = buffer.getNullCell();
  for (let y = start; y <= end; y++) {
    const line = buffer.getLine(y);
    if (!line) return [];
    for (let x = 0; x < cols; x++) {
      line.getCell(x, cell);
      if (!cell.getWidth()) continue;
      const chars = cell.getChars();
      // A double-width glyph can leave a padding cell before a soft wrap.
      if (!chars && x === cols - 1 && y < end && buffer.getLine(y + 1)?.getCell(0)?.getWidth() === 2) continue;
      const value = chars || ' ';
      for (let i = 0; i < value.length; i++) positions.push(y * cols + x);
      text += value;
    }
  }
  const result: Token[] = [];
  const tokens = /"([^"\r\n]+)"|'([^'\r\n]+)'|[^\s"'<>‘’“”\x60，。；！？、：]+/gu;
  for (const match of text.matchAll(tokens)) {
    if (!/[\\/.:]/.test(match[0])) continue;
    const quoted = match[1] ?? match[2];
    // Keep balanced leading route segments such as [locale]/... and (group)/....
    const raw = quoted ?? match[0].replace(/^[（【《]+|^[(\[{]+(?![^/\\]*[)\]}][/\\])/, '');
    const value = quoted ?? trim(raw);
    const offset = match.index + (quoted ? 1 : match[0].length - raw.length);
    if (!value || (!match.index && buffer.getLine(start)?.isWrapped) ||
      (offset + value.length === text.length && buffer.getLine(end + 1)?.isWrapped)) continue;
    const first = positions[offset]!, last = positions[offset + value.length - 1]!;
    const y1 = Math.floor(first / cols), y2 = Math.floor(last / cols);
    if (row < y1 + 1 || row > y2 + 1) continue;
    const target = parse(value);
    if (!target) continue;
    const width = buffer.getLine(y2)!.getCell(last % cols)!.getWidth();
    result.push({ ...target, text: value, range: {
      start: { x: first % cols + 1, y: y1 + 1 }, end: { x: last % cols + width, y: y2 + 1 },
    } });
  }
  return result;
}
