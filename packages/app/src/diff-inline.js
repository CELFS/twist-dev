import { MyersDiffAlgorithm } from 'monaco-editor/editor/common/diff/defaultLinesDiffComputer/algorithms/myersDiffAlgorithm.js';
import { LcsDiff } from 'monaco-editor/base/common/diff/diff.js';

const myers = new MyersDiffAlgorithm();
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function characters(text) {
  if (/^[\x00-\x7f\u3400-\u9fff]*$/.test(text)) return { text, offset: i => i };
  const parts = [], offsets = [];
  for (const { segment, index } of graphemes.segment(text)) {
    parts.push(segment);
    offsets.push(index);
  }
  offsets.push(text.length);
  return { text: parts, offset: i => offsets[i] };
}

// When all shared characters occur in the same order, their original positions
// determine every gap. Leave ambiguous repetitions to Myers with both inputs intact.
function forcedGaps(a, b, start, left, right) {
  const old = new Set(a.slice(start, left)), next = new Set(b.slice(start, right));
  const changes = [];
  for (let x = start, y = start; x < left || y < right; x++, y++) {
    const from = x, to = y;
    while (x < left && !next.has(a[x])) x++;
    while (y < right && !old.has(b[y])) y++;
    if (x !== from || y !== to) changes.push([from, x, to, y]);
    if (x === left && y === right) break;
    if (x === left || y === right || a[x] !== b[y]) return;
  }
  return changes;
}

function compare(a, b) {
  // Match the suffix first so an insertion before a quoted item keeps its own opening quote.
  let left = a.length, right = b.length, start = 0;
  while (left && right && a[left - 1] === b[right - 1]) { left--; right--; }
  while (start < left && start < right && a[start] === b[start]) start++;
  if (left === start && right === start) return [];
  if (left === start || right === start) return [[start, left, start, right]];
  const gaps = forcedGaps(a, b, start, left, right);
  if (gaps) return gaps;
  const sequence = (text, end) => ({
    length: end - start, getElement: i => text[i + start], getElements: () => Array.from(text.slice(start, end)),
  });
  const old = sequence(a, left), next = sequence(b, right);
  const { diffs } = myers.compute(old, next);
  // Once the search reaches the edge of the edit grid Monaco can skip diagonals
  // on asymmetric inputs. Keep its tie order unless the exact LCS is longer.
  const distance = diffs.reduce((sum, d) => sum + d.seq1Range.length + d.seq2Range.length, 0);
  if (distance > Math.min(old.length, next.length)) {
    const common = commonLength(a.slice(start, left))(b.slice(start, right));
    if (old.length + next.length - 2 * common < distance) {
      return new LcsDiff(old, next).ComputeDiff(false).changes.map(d => [
        start + d.originalStart, start + d.originalStart + d.originalLength,
        start + d.modifiedStart, start + d.modifiedStart + d.modifiedLength,
      ]);
    }
  }
  return diffs.map(({ seq1Range: x, seq2Range: y }) =>
    [start + x.start, start + x.endExclusive, start + y.start, start + y.endExclusive]);
}

// Score candidate lines without building edit paths. Each set bit marks a column
// where the longest common subsequence grows. Carry the shift and borrow across words.
function commonLength(text) {
  const masks = Array.from({ length: Math.ceil(text.length / 32) }, () => new Map());
  for (let i = 0; i < text.length; i++) {
    const word = masks[i >>> 5];
    word.set(text[i], word.get(text[i]) | (1 << (i & 31)));
  }
  const bits = new Uint32Array(masks.length);
  return other => {
    bits.fill(0);
    for (const char of other) {
      let carry = 1, borrow = 0;
      for (let i = 0; i < bits.length; i++) {
        const prev = bits[i];
        const x = (prev | masks[i].get(char)) >>> 0;
        const y = ((prev << 1) | carry) >>> 0;
        const difference = x - y - borrow;
        bits[i] = x & ~difference;
        carry = prev >>> 31;
        borrow = difference < 0 ? 1 : 0;
      }
    }
    let count = 0;
    for (let word of bits) while (word) { word &= word - 1; count++; }
    return count;
  };
}

// Pair lines in source order, placing surplus lines where the most equal characters survive.
function align(short, long, pair) {
  const extra = long.length - short.length;
  if (!extra) {
    short.forEach((line, i) => pair(line, long[i]));
    return;
  }
  const scores = new Float64Array(extra + 1);
  const take = short.map(() => new Uint8Array(extra + 1));
  for (let i = 0; i < short.length; i++) {
    const common = commonLength(short[i].text);
    for (let j = 0; j <= extra; j++) {
      const score = scores[j] + common(long[i + j].text);
      if (j && scores[j - 1] >= score) scores[j] = scores[j - 1];
      else {
        scores[j] = score;
        take[i][j] = 1;
      }
    }
  }
  for (let i = short.length - 1, j = extra; i >= 0; i--) {
    while (!take[i][j]) j--;
    pair(short[i], long[i + j]);
  }
}

function record(line, changes, side, ranges) {
  let part = 0;
  for (const change of changes) {
    const from = line.offset(change[side]) + 1, to = line.offset(change[side + 1]) + 1;
    if (from === to) continue;
    while (line.parts[part].end <= from) part++;
    for (let i = part; i < line.parts.length && line.parts[i].start < to; i++) {
      const { row, start, end } = line.parts[i];
      ranges.get(row).push([Math.max(from, start) - start, Math.min(to, end) - start]);
    }
  }
}

export function inlineChanges(pages, { total, pageSize }) {
  const ranges = new Map();
  const read = index => pages.get(Math.floor(index / pageSize))?.rows[index % pageSize];
  const changed = row => row && (row[0] === 'removed' || row[0] === 'added' || row[0] === 'no-newline');
  function collect(index) {
    let first = index, end = index + 1;
    while (changed(read(first - 1))) first--;
    while (changed(read(end))) end++;
    for (let i = first; i < end; i++) ranges.set(i, []);
    // An unloaded page may change the alignment of the entire block.
    if ((first && !read(first - 1)) || (end < total && !read(end))) return;
    const removed = [], added = [];
    for (let i = first; i < end; i++) {
      const row = read(i);
      if (row[0] === 'no-newline') continue;
      const lines = row[0] === 'removed' ? removed : added;
      if (row.length > 2) lines.push({ source: '', parts: [] });
      const line = lines.at(-1);
      const start = line.source.length;
      line.source += row[1];
      line.parts.push({ row: i, start, end: line.source.length });
    }
    if (!removed.length || !added.length) return;
    for (const line of [...removed, ...added]) {
      Object.assign(line, characters(line.source.slice(1).replace(/\r?\n$/, '')));
    }
    function pair(before, after) {
      const changes = compare(before.text, after.text);
      record(before, changes, 0, ranges);
      record(after, changes, 2, ranges);
    }
    if (removed.length <= added.length) align(removed, added, pair);
    else align(added, removed, (after, before) => pair(before, after));
  }
  return index => {
    if (!ranges.has(index)) collect(index);
    return ranges.get(index);
  };
}

// Split only text inside existing syntax tokens. Search marks keep their own background.
export function paintChanges(line, ranges) {
  if (!ranges.length) return;
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let offset = 0, index = 0;
  for (let node = walker.nextNode(); node && index < ranges.length;) {
    const next = walker.nextNode();
    const text = node.data, end = offset + text.length;
    if (node.parentElement.tagName !== 'MARK' && ranges[index][0] < end) {
      const fragment = document.createDocumentFragment();
      let pos = offset;
      while (index < ranges.length && ranges[index][0] < end) {
        const [from, to] = ranges[index];
        if (from > pos) fragment.append(text.slice(pos - offset, from - offset));
        const part = document.createElement('span');
        part.className = 'diff-change';
        part.textContent = text.slice(Math.max(from - offset, 0), to - offset);
        fragment.append(part);
        pos = to;
        if (to > end) break;
        index++;
      }
      if (pos < end) fragment.append(text.slice(pos - offset));
      node.replaceWith(fragment);
    }
    while (index < ranges.length && ranges[index][1] <= end) index++;
    offset = end;
    node = next;
  }
}
