import type { Terminal } from '@xterm/xterm';

function isPromptDot(span: Element | null) {
  return span instanceof HTMLElement && span.style.color === 'rgb(85, 199, 220)' && span.textContent === '•';
}

// Match the two truecolor endpoints of the bundled zsh prompt, even across wraps.
function promptCells(terminal: Terminal, rows: HTMLCollection) {
  const buffer = terminal.buffer.active;
  const cursor = buffer.baseY + buffer.cursorY;
  if (buffer.type !== 'normal' || cursor >= buffer.viewportY + terminal.rows) return [];
  let start = cursor;
  while (start > buffer.viewportY && buffer.getLine(start)?.isWrapped) start--;
  const cells: HTMLElement[] = [];
  for (let y = start; y <= cursor; y++) {
    const row = rows[y - buffer.viewportY];
    if (!row) return [];
    for (const span of row.children) {
      if (!(span instanceof HTMLElement) || !span.style.color) return [];
      if (!cells.length && !isPromptDot(span)) return [];
      cells.push(span);
      if (span.style.color === 'rgb(145, 239, 169)' && /^[%#]$/.test(span.textContent ?? '')) return cells;
    }
  }
  return [];
}

// xterm replaces spans on repaint. Keep the same phase while typing without
// touching the terminal buffer, cursor or PTY.
export function animatePrompt(terminal: Terminal) {
  const rows = terminal.element?.querySelector('.xterm-rows');
  if (!rows) return;
  let active: HTMLElement[] = [];
  // Focus and selection also replace rows without firing xterm's onRender.
  const observer = new MutationObserver(changes => {
    // Keep the dot the same size when xterm redraws earlier prompts in scrollback.
    for (const { target } of changes) {
      if (target.parentNode !== rows || !(target instanceof HTMLElement)) continue;
      const dot = target.firstElementChild;
      if (dot && isPromptDot(dot)) dot.classList.add('prompt-dot');
    }
    const cells = promptCells(terminal, rows.children);
    if (active.length === cells.length && cells.every((cell, i) => cell === active[i])) return;
    for (const cell of active) cell.classList.remove('prompt-flow');
    const phase = Number(document.timeline.currentTime) % 3200;
    cells.forEach((cell, i) => {
      cell.style.setProperty('--prompt-phase', (i / cells.length * 2400 - 3200 - phase) + 'ms');
      cell.classList.add('prompt-flow');
    });
    active = cells;
  });
  observer.observe(rows, { childList: true, subtree: true });
  return observer;
}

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
