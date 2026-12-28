import { spawn } from 'node:child_process';

// 只缓存有限的连续页。页被淘汰后重新生成，并核对完整版本再返回。
const pageSize = 128;
const rowLength = 1024;
const snapshots = new Map();
const budget = 16 * 1024 * 1024;

export function cachedPage(key, version, page) {
  const entry = snapshots.get(key);
  if (!entry || entry.version !== version || !entry.pages.has(page)) return;
  entry.timer.refresh();
  return result(entry, page);
}

function result({ version, total, pages }, page) {
  return { version, total, pageSize, page, rows:JSON.parse(pages.get(page).toString()) };
}

export function diffPages(page, added) {
  const pages = new Map();
  let bytes = 0, total = 0, rows = [], pending = '', continuation;
  let targetLine = added ? 1 : 0;
  function flush() {
    const index = Math.floor((total - 1) / pageSize);
    if (rows.length) {
      const data = Buffer.from(JSON.stringify(rows));
      pages.set(index, data);
      bytes += data.length;
      // 回滚查看上一页时，也能复用目标页前面的内容。
      while (index < page && bytes > budget / 2) {
        const oldest = pages.keys().next().value;
        bytes -= pages.get(oldest).length;
        pages.delete(oldest);
      }
    }
    rows = [];
  }
  function emit(text, more) {
    if (added && continuation === undefined) text = '+' + text;
    const kind = continuation ?? (text.startsWith('+') ? 'added' : text.startsWith('-') ? 'removed' :
      text.startsWith('@@') ? 'hunk' : '');
    // Track the new side across chunks and pages. Headers and deleted lines have no source text.
    const first = continuation === undefined;
    const header = first && kind === 'hunk' && /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (header) targetLine = Number(header[1]);
    const source = first && targetLine && (added || text[0] === '+' || text[0] === ' ');
    continuation = more ? kind : undefined;
    if (bytes < budget) rows.push(source ? [kind, text, targetLine] : [kind, text]);
    if (source) targetLine++;
    if (++total % pageSize === 0) flush();
  }
  return {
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
      if (!total && added) {
        rows.push(['empty', '']);
        total++;
      }
      if (rows.length) flush();
      if (!total && !page) pages.set(0, Buffer.from('[]'));
      if (!pages.has(page)) throw Error();
      const entry = { pages, version, total };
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
  const child = spawn('git', args, { cwd, env, stdio:['ignore', 'pipe', 'ignore'] });
  const stop = () => child.kill('SIGKILL');
  signal.addEventListener('abort', stop, { once:true });
  const idle = setTimeout(stop, 60000);
  const done = new Promise(resolve => {
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
  try {
    for await (const data of child.stdout) {
      signal.throwIfAborted();
      idle.refresh();
      consume(data);
    }
    if (!await done) throw Error();
  } finally {
    clearTimeout(idle);
    signal.removeEventListener('abort', stop);
    if (child.exitCode === null && child.signalCode === null) stop();
    await done;
  }
}
