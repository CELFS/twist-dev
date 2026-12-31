import { captureGit } from './diagnostic.ts';
import { spawn } from 'node:child_process';

// 只缓存有限的连续页。页被淘汰后重新生成，并核对完整版本再返回。
const pageSize = 128;
const rowLength = 1024;
const snapshots = new Map();
const budget = 16 * 1024 * 1024;

export function clearDiffPages() {
  for (const entry of snapshots.values()) clearTimeout(entry.timer);
  snapshots.clear();
}

export function cachedPage(key, version, page) {
  const entry = snapshots.get(key);
  if (!entry || entry.version !== version || !entry.pages.has(page)) return;
  entry.timer.refresh();
  return result(entry, page);
}

function result({ version, total, pages, addedLines, lineDigits }, page) {
  const { data, changes, next } = pages.get(page);
  const rows = JSON.parse(data.toString());
  if (!page && addedLines) rows[0][1] = addedLines === 1 ? '+1' : '+1–' + addedLines;
  return { version, total, pageSize, page, rows, lineDigits,
    changes:next.row === undefined ? changes : [...changes, next.row] };
}

// Keep hunk counters across stream chunks and page boundaries, including split long lines.
function patchRows(mode, append) {
  let before = 0, after = 0, left = 0, right = 0, inside = false, continued;
  const range = (start, count) => count === 1 ? String(start) : count ? start + '–' + (start + count - 1) : start + ',0';
  const cards = mode === 'hunks';
  function end() {
    if (left || right) throw Error();
    if (inside && cards) append(['hunk-end', '']);
  }
  return {
    emit(text, more) {
      if (continued !== undefined) {
        if (continued !== 'skip') append([continued, text]);
        if (!more) continued = undefined;
        return;
      }
      if (mode === 'blob') {
        append(['context', ' ' + text, ++after, ++before]);
        if (more) continued = 'context';
        return;
      }
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
      if (header) {
        if (!cards && (inside || Number(header[1]) > 1 || Number(header[3]) > 1)) throw Error();
        end();
        inside = true;
        before = Number(header[1]);
        left = Number(header[2] ?? 1);
        after = Number(header[3]);
        right = Number(header[4] ?? 1);
        if (cards) append(['hunk', '−' + range(before, left) + '  +' + range(after, right)]);
        if (more) continued = 'skip';
        return;
      }
      if (!inside) {
        if (more) continued = 'skip';
        return;
      }
      if (text.startsWith('\\ ')) {
        append(['no-newline', '']);
        return;
      }
      const kind = text[0] === '+' ? 'added' : text[0] === '-' ? 'removed' : 'context';
      const old = kind !== 'added', next = kind !== 'removed';
      if ((old && --left < 0) || (next && --right < 0)) throw Error();
      append([kind, text, next ? after++ : null, old ? before++ : null]);
      if (more) continued = kind;
    },
    end,
  };
}

export function diffPages(page, added, mode) {
  const pages = new Map();
  let bytes = 0, total = 0, rows = [], pending = '', continuation;
  // Each page keeps the nearest change on either side, even outside the cached window.
  let changes = [], next = {}, changing = false;
  let targetLine = added ? 1 : 0;
  let lastOld = 0, lastNew = 0;
  let inPatch = !!mode || added;
  function flush() {
    const index = Math.floor((total - 1) / pageSize);
    if (rows.length) {
      const data = Buffer.from(JSON.stringify(rows));
      pages.set(index, { data, changes, next });
      bytes += data.length;
      // 回滚查看上一页时，也能复用目标页前面的内容。
      while (index < page && bytes > budget / 2) {
        const oldest = pages.keys().next().value;
        bytes -= pages.get(oldest).data.length;
        pages.delete(oldest);
      }
    }
    rows = [];
    changes = changes.slice(-1);
  }
  function append(row) {
    const changed = inPatch && (row[0] === 'added' || row[0] === 'removed');
    if (changed && !changing) {
      next.row = total;
      next = {};
      changes.push(total);
    }
    if (row[0] !== 'no-newline' && (changed || !row[1].startsWith('\\ '))) changing = changed;
    store(row);
  }
  function store(row) {
    // Keep the gutter stable across pages, even when earlier rows have been evicted.
    if (row[3]) lastOld = row[3];
    if (row[2]) lastNew = row[2];
    if (bytes < budget) rows.push(row);
    if (++total % pageSize === 0) flush();
  }
  // An unchanged blob contains only context rows, so it has no changes to index.
  const patch = mode && !added ? patchRows(mode, mode === 'blob' ? store : append) : undefined;
  const addedCard = added && mode === 'hunks';
  function emit(text, more) {
    if (patch) return patch.emit(text, more);
    // Untracked files arrive as raw text. Their single hunk's range is known only after the last chunk.
    if (addedCard && !total) append(['hunk', '']);
    if (added && continuation === undefined) text = '+' + text;
    const kind = continuation ?? (text.startsWith('+') ? 'added' : text.startsWith('-') ? 'removed' :
      text.startsWith('@@') ? 'hunk' : '');
    // Track the new side across chunks and pages. Headers and deleted lines have no source text.
    const first = continuation === undefined;
    const header = first && kind === 'hunk' && /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (header) {
      inPatch = true;
      targetLine = Number(header[1]);
    }
    const source = first && targetLine && (added || text[0] === '+' || text[0] === ' ');
    continuation = more ? kind : undefined;
    append(source ? [kind, text, targetLine] : [kind, text]);
    if (source) targetLine++;
  }
  return {
    hasRows: () => total > 0,
    write(chunk) {
      const text = pending + chunk;
      let start = 0;
      while (start < text.length) {
        const end = text.indexOf('\n', start);
        const stop = end < 0 ? text.length : end;
        // 超长行拆成连续显示行，保留颜色，不在代理对中间截断。
        while (stop - start > rowLength) {
          let split = start + rowLength;
          if (/[\uD800-\uDBFF]/.test(text[split - 1])) split--;
          emit(text.slice(start, split), true);
          start = split;
        }
        if (end < 0) break;
        emit(text.slice(start, end + 1), false);
        start = end + 1;
      }
      pending = text.slice(start);
    },
    finish(key, version) {
      if (pending) emit(pending, false);
      patch?.end();
      if (addedCard && total) append(['hunk-end', '']);
      if (!total && (added || mode === 'blob' || mode === 'full')) {
        rows.push(['empty', '']);
        total++;
      }
      if (rows.length) flush();
      if (!total && !page) pages.set(0, { data:Buffer.from('[]'), changes, next });
      if (!pages.has(page)) throw Error();
      const lineDigits = mode ? [String(lastOld).length, String(lastNew).length] : undefined;
      const entry = { pages, version, total, lineDigits, addedLines:addedCard ? targetLine - 1 : 0 };
      const drop = id => {
        clearTimeout(snapshots.get(id).timer);
        snapshots.delete(id);
      };
      if (snapshots.has(key)) drop(key);
      if (snapshots.size >= 4) drop(snapshots.keys().next().value);
      snapshots.set(key, entry);
      entry.timer = setTimeout(() => drop(key), 60000);
      entry.timer.unref();
      return result(entry, page);
    },
  };
}

// 按流计算完整补丁的版本，避免 execFile 缓冲整个补丁。
export async function streamDiff(cwd, args, env, signal, consume) {
  signal.throwIfAborted();
  const child = spawn('git', args, { cwd, env, stdio:['ignore', 'pipe', 'pipe'] });
  const fail = captureGit(child, ['diff']);
  const stop = () => child.kill('SIGKILL');
  signal.addEventListener('abort', stop, { once:true });
  const idle = setTimeout(stop, 60000);
  const done = new Promise(resolve => {
    child.once('error', resolve);
    child.once('close', (code, signal) => resolve(code === 0 ? null : Object.assign(new Error(), { code, signal })));
  });
  try {
    for await (const data of child.stdout) {
      signal.throwIfAborted();
      idle.refresh();
      await consume(data);
    }
    const error = await done;
    if (error) fail(error);
  } finally {
    clearTimeout(idle);
    signal.removeEventListener('abort', stop);
    if (child.exitCode === null && child.signalCode === null) stop();
    await done;
  }
}
