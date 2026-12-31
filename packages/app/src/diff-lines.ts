import { GitRequestError } from '@twist/client';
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

export type DiffCursor = () => Promise<{ page: string; row: string; version: string }>;

export function focusDiffLines(output: HTMLElement, signal: AbortSignal, first: DiffPage, load: ReadPage, failed: () => void,
  select?: (cursor?: DiffCursor) => void) {
  const mac = navigator.platform.startsWith('Mac');
  let caret: { row: number; offset: number } | undefined;
  function clear() {
    output.querySelector('[data-caret]')?.removeAttribute('data-caret');
    caret = undefined;
    select?.();
  }
  function paint() {
    if (!caret) return;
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
  const marker = output.parentElement!.querySelector<HTMLElement>('.diff-hint');
  output.addEventListener('blur', event => {
    if (!marker?.contains(event.relatedTarget as Node | null)) clear();
  }, { signal });
  document.addEventListener('focusin', event => {
    if (caret && event.target !== output && !marker?.contains(event.target as Node) &&
      !(event.target as Element).closest('.commit-tip')) clear();
  }, { signal });
  signal.addEventListener('abort', clear, { once: true });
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
    const selected = caret;
    select?.(async () => {
      // A continuation can start a page. Only send the row that owns the source numbers.
      let index = selected.row;
      for (;;) {
        const page = Math.floor(index / first.pageSize);
        const data = await load(page);
        if (signal.aborted || caret !== selected) throw Error('staleGit');
        let row = index % first.pageSize;
        while (row >= 0 && data.rows[row]!.length === 2) row--;
        if (row >= 0) return { page: String(page), row: String(row), version: first.version };
        index = page * first.pageSize - 1;
        if (index < 0) throw Error('staleGit');
      }
    });
  }, { signal });
  output.addEventListener('keydown', event => {
    const trigger = event.key === 'Tab' && !event.shiftKey && marker?.querySelector('button');
    if (caret && trigger && trigger.getClientRects().length) {
      event.preventDefault();
      trigger.focus({ preventScroll: true });
      return;
    }
    if (!caret || event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey ||
      !(mac ? event.metaKey : event.ctrlKey) || event.key.toLowerCase() !== 'c' || !window.getSelection()?.isCollapsed) return;
    event.preventDefault();
    const current = caret;
    void sourceLine(current.row, first, load).then(text => {
      if (!signal.aborted && current === caret) return writeClipboard(text);
    }).catch(error => { if (!signal.aborted && !(error instanceof GitRequestError)) failed(); });
  }, { signal });
  return paint;
}
