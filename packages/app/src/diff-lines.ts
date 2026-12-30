import type { DiffPage } from '@twist/types';
import { writeClipboard } from './copy-gesture';

type ReadPage = (page: number) => Promise<DiffPage>;

// Only the first segment carries line numbers and a diff prefix. A line can span pages.
export async function sourceLine(index: number, { pageSize, total }: DiffPage, load: ReadPage) {
  let page: DiffPage;
  async function read(i: number) {
    const target = Math.floor(i / pageSize);
    if (page?.page !== target) page = await load(target);
    return page.rows[i % pageSize]!;
  }
  let row = await read(index);
  const parts = [row[1]];
  let start = index;
  while (row.length === 2 && start > 0) {
    row = await read(--start);
    parts.push(row[1]);
  }
  parts.reverse();
  while (!parts.at(-1)!.endsWith('\n') && ++index < total) {
    const next = await read(index);
    if (next.length !== 2 || next[0] !== row[0]) break;
    parts.push(next[1]);
  }
  return parts.join('').slice(1);
}

export function focusDiffLines(output: HTMLElement, signal: AbortSignal, first: DiffPage, load: ReadPage, failed: () => void) {
  const mac = navigator.platform.startsWith('Mac');
  let caret: { row: number; offset: number } | undefined;
  function clear() {
    output.querySelector('[data-caret]')?.removeAttribute('data-caret');
    caret = undefined;
  }
  function paint() {
    if (!caret || document.activeElement !== output) return;
    const line = output.querySelector<HTMLElement>(`[data-row="${caret.row}"]`);
    if (!line) return;
    const nodes = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let offset = caret.offset;
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const size = node.textContent!.length;
      if (offset > size) { offset -= size; continue; }
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const rect = range.getClientRects()[0];
      if (!rect) return;
      const bounds = line.getBoundingClientRect();
      line.style.setProperty('--caret-x', rect.left - bounds.left - line.clientLeft + 'px');
      line.style.setProperty('--caret-y', rect.top - bounds.top + 'px');
      line.setAttribute('data-caret', '');
      return;
    }
  }
  output.addEventListener('blur', clear, { signal });
  output.addEventListener('pointerdown', clear, { signal });
  output.addEventListener('click', event => {
    const line = event.target instanceof Element && event.target.closest<HTMLElement>('[data-numbers]');
    const selection = window.getSelection();
    if (!line || !selection?.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0).cloneRange();
    if (!line.contains(range.endContainer)) return;
    range.setStart(line, 0);
    const length = line.textContent!.replace(/\r?\n$/, '').length;
    caret = { row: Number(line.dataset.row), offset: Math.min(length, range.toString().length) };
    output.focus({ preventScroll: true });
    paint();
  }, { signal });
  output.addEventListener('keydown', event => {
    if (!caret || event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey ||
      !(mac ? event.metaKey : event.ctrlKey) || event.key.toLowerCase() !== 'c' || !window.getSelection()?.isCollapsed) return;
    event.preventDefault();
    const current = caret;
    void sourceLine(current.row, first, load).then(text => {
      if (!signal.aborted && current === caret) return writeClipboard(text);
    }).catch(() => { if (!signal.aborted) failed(); });
  }, { signal });
  return paint;
}
