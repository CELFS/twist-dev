import { focusDiffLines } from './diff-lines.ts';
import { inlineChanges, paintChanges } from './diff-inline.js';

const overscan = 12;
const maxHeight = 16000000;

// 未加载的行先按一行估算。用稀疏树状数组累加折行高度，无需遍历整份差异。
function rowLayout(total, height) {
  const extra = new Map();
  function top(index) {
    let value = index * height;
    for (let i = index; i > 0; i -= i & -i) value += extra.get(i) || 0;
    return value;
  }
  function measure(index, size) {
    const delta = size - (top(index + 1) - top(index));
    if (!delta) return;
    for (let i = index + 1; i <= total; i += i & -i) extra.set(i, (extra.get(i) || 0) + delta);
  }
  function rowAt(offset) {
    if (!extra.size) return Math.min(total - 1, Math.floor(offset / height));
    let low = 0, high = total;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (top(mid) <= offset) low = mid;
      else high = mid;
    }
    return low;
  }
  return { top, measure, rowAt };
}

export async function showDiff(output, signal, load, position, fail, wrapButton, labels, navigate, ready, path, copyFailed, selectLine) {
  const first = await load(0, '', signal);
  if (signal.aborted) return;
  const { total, pageSize, version } = first;
  if (!total) {
    output.textContent = labels.noDiff;
    ready({ async *scan() {}, highlight() {} });
    return;
  }
  const pages = new Map([[0, first]]);
  const pending = new Map();
  const box = document.createElement('div');
  const [oldDigits, newDigits] = first.lineDigits ?? [6, 6];
  box.style.setProperty('--number-width', (oldDigits + newDigits + 2.5) + 'ch');
  const style = getComputedStyle(output);
  const height = parseFloat(style.lineHeight);
  const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  output.replaceChildren(box);
  let layout = rowLayout(total, height);
  let wrapped, width, frame, start = -1, end = -1;
  let selected = output.dataset.diffMode === 'full' && position.row === undefined ? first.changes[0] : undefined;
  let restore = selected === undefined ? position : { row: selected };
  let left = position.left || 0;
  let wrappedPosition;
  let selectedTop, previous, next;
  let highlight, revealMatch;
  let paint, changes;
  if (output.dataset.diffMode) {
    void import('./diff-syntax.js').then(({ diffSyntax }) => {
      if (!signal.aborted) return diffSyntax(path, first, pages, signal, render => {
        paint = render;
        start = -1;
        schedule();
      });
    }).catch(error => { if (!signal.aborted) console.error(error); });
  }
  const content = data => data[0] === 'empty' ? labels.emptyFile :
    data[0] === 'no-newline' ? labels.noNewline : data[1];
  async function readPage(page, abort, interactive) {
    const result = await load(page, version, abort, interactive);
    if (result.version !== version || result.total !== total || result.page !== page) throw Error('staleGit');
    return result;
  }
  const paintCaret = output.dataset.diffMode ? focusDiffLines(output, signal, first,
    async page => pages.get(page) ?? readPage(page, signal, true), copyFailed, selectLine) : undefined;
  ready({
    async *scan(abort) {
      for (let page = 0; page * pageSize < total; page++) {
        const result = pages.get(page) ?? await readPage(page, abort, true);
        if (signal.aborted || abort.aborted) return;
        for (const row of result.rows) {
          const continuation = ['added', 'removed', 'context'].includes(row[0]) && row.length === 2 && output.dataset.diffMode;
          yield { text: content(row), continuation: !!continuation };
        }
      }
    },
    highlight(render, row) {
      highlight = render;
      revealMatch = row;
      start = -1;
      if (row !== undefined) jump(row);
      else schedule();
    },
  });
  function jump(row) {
    if (signal.aborted || row === undefined) return;
    selected = row;
    restore = { row };
    schedule();
  }
  function directions(row) {
    const changes = pages.get(Math.floor(row / pageSize))?.changes;
    const before = changes?.findLast(index => index < row);
    const after = changes?.find(index => index > row);
    if (before === previous && after === next) return;
    previous = before;
    next = after;
    navigate({ previous:before === undefined ? undefined : () => jump(before),
      next:after === undefined ? undefined : () => jump(after) });
  }

  // 超出浏览器布局高度时压缩滚动距离，行高保持不变。
  function scale() {
    const size = layout.top(total);
    if (size <= maxHeight) return 1;
    const viewport = output.clientHeight - padding;
    return (size - viewport) / (maxHeight - viewport);
  }
  function anchor() {
    const offset = Math.max(0, output.scrollTop * scale());
    const row = layout.rowAt(offset);
    const bottom = output.scrollTop > 0 && output.scrollHeight - output.clientHeight - output.scrollTop <= 1;
    return { row, within:offset - layout.top(row), bottom };
  }

  function schedule() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(draw);
  }
  async function fetchPage(page) {
    const controller = new AbortController();
    pending.set(page, controller);
    try {
      const result = await readPage(page, controller.signal);
      if (controller.signal.aborted) return;
      pages.set(page, result);
      changes = undefined;
      start = -1;
      schedule();
    } catch (error) {
      if (!controller.signal.aborted) fail(error);
    } finally {
      if (pending.get(page) === controller) pending.delete(page);
    }
  }
  function draw() {
    frame = 0;
    if (signal.aborted) return;
    let current = restore || anchor();
    const wrap = wrapButton.classList.contains('active');
    if (wrapped !== wrap || (wrap && width !== box.clientWidth)) {
      // 单行模式可能整页都能放下，切回来时恢复原来读到的折行。
      if (wrapped && !wrap) wrappedPosition = { ...current };
      if (wrapped === false) {
        left = output.scrollLeft;
        if (wrappedPosition?.top === output.scrollTop) current = wrappedPosition;
      }
      wrapped = wrap;
      box.classList.toggle('wrapped', wrap);
      if (wrap) output.scrollLeft = 0;
      width = box.clientWidth;
      layout = rowLayout(total, height);
      start = -1;
    }
    const row = Math.min(current.row || 0, total - 1);
    directions(selected ?? row);
    const from = Math.max(0, row - overscan);
    const to = Math.min(total, row + Math.ceil(output.clientHeight / height * (output.dataset.diffMode === 'hunks' ? 1.3 : 1)) + overscan);
    if (start === from && end === to && scale() === 1 && !restore) return;
    start = from;
    end = to;
    const low = Math.floor(start / pageSize), high = Math.floor((end - 1) / pageSize);
    for (const [page, controller] of pending) {
      if (page < low || page > high) {
        controller.abort();
        pending.delete(page);
      }
    }
    for (const page of pages.keys()) if (page < low - 2 || page > high + 2) {
      pages.delete(page);
      changes = undefined;
    }
    for (let page = low; page <= high && pending.size < 2; page++) {
      if (!pages.has(page) && !pending.has(page)) fetchPage(page);
    }
    const fragment = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const data = pages.get(Math.floor(i / pageSize))?.rows[i % pageSize];
      if (!data) continue;
      const span = document.createElement('span');
      span.dataset.row = i;
      if (i === selected) span.setAttribute('aria-current', 'true');
      if (data[2]) span.dataset.line = data[2];
      if (output.dataset.diffMode && ['context', 'added', 'removed'].includes(data[0])) {
        span.dataset.numbers = String(data[3] ?? '').padStart(oldDigits) + ' ' + String(data[2] ?? '').padStart(newDigits);
      }
      span.className = data[0];
      span.textContent = content(data);
      highlight?.(span, i);
      if (paint) {
        try { paint(span, i); }
        catch (error) {
          // A grammar error must never prevent reading or searching the diff.
          paint = undefined;
          console.error(error);
        }
      }
      if (output.dataset.diffMode && (data[0] === 'added' || data[0] === 'removed')) {
        changes ??= inlineChanges(pages, first);
        paintChanges(span, changes(i));
      }
      fragment.append(span);
    }
    box.replaceChildren(fragment);
    // 批量测量后按原行定位，避免上方行折行时当前内容向下跳动。
    if (wrapped || output.dataset.diffMode === 'hunks') {
      for (const span of box.children) {
        if (wrapped || span.className === 'hunk-end') layout.measure(Number(span.dataset.row), span.offsetHeight);
      }
    }
    if (!wrapped) {
      // 各行共用已渲染过的最大宽度，最长行滚出虚拟窗口后仍保留横向位置。
      const widest = box.scrollWidth;
      if (widest > box.clientWidth) box.style.setProperty('--line-width', widest + 'px');
    }
    const size = layout.top(total);
    box.style.height = Math.min(maxHeight, size) + 'px';
    const within = current.within || 0;
    const lastLine = Math.max(0, layout.top(row + 1) - layout.top(row) - height);
    const offset = current.bottom ? Math.max(0, size + padding - output.clientHeight) :
      layout.top(row) + Math.min(within, lastLine + within % height);
    const ratio = scale();
    const top = offset / ratio;
    for (const span of box.children) span.style.top = (layout.top(Number(span.dataset.row)) + top - offset) + 'px';
    paintCaret?.();
    output.scrollTop = top;
    if (selected !== undefined) selectedTop = output.scrollTop;
    if (!wrapped && wrappedPosition) wrappedPosition.top ??= output.scrollTop;
    if (pages.has(Math.floor(row / pageSize))) {
      restore = null;
      Object.assign(position, anchor(), { left:left || output.scrollLeft });
    }
    if (!wrapped && left && !pending.size) {
      output.scrollLeft = left;
      left = 0;
    }
    if (!restore && Math.abs(output.scrollTop - top) > 1) schedule();
    if (revealMatch !== undefined && pages.has(Math.floor(revealMatch / pageSize))) {
      revealMatch = undefined;
      box.querySelector('mark[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(output);
  wrapButton.addEventListener('click', schedule, { signal });
  output.addEventListener('scroll', () => {
    if (!restore && selected !== undefined && selectedTop !== output.scrollTop) {
      selected = undefined;
      start = -1;
    }
    if (!restore) Object.assign(position, anchor(), { left:left || output.scrollLeft });
    schedule();
  }, { signal });
  signal.addEventListener('abort', () => {
    if (!restore) Object.assign(position, anchor(), { left:left || output.scrollLeft });
    observer.disconnect();
    cancelAnimationFrame(frame);
    for (const controller of pending.values()) controller.abort();
    pages.clear();
  }, { once:true });
  draw();
}
