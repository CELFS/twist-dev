import { matchesGlob } from 'node:path';
import type { FileMatch, SearchCursor, SearchOptions } from '@twist/types';
import { ProjectError } from './directories.ts';
import { safePath, sensitive } from './git/changes.mjs';

type PageOptions = SearchOptions & { cursor?: SearchCursor };
export function searchOptions(raw?: string): PageOptions {
  if (!raw) return { directory: '', include: '', exclude: '', opened: false, caseSensitive: false,
    regex: false, wholeWord: false, tabs: [] };
  const opt: PageOptions = JSON.parse(raw);
  const cursor = opt?.cursor;
  if (cursor !== undefined && (!cursor || typeof cursor.path !== 'string' || !safePath(cursor.path) ||
    sensitive(cursor.path) || !Number.isSafeInteger(cursor.skip) || cursor.skip < 0 ||
    (cursor.version !== undefined && typeof cursor.version !== 'string'))) throw new ProjectError('searchScopeError');
  if (!opt || [opt.directory, opt.include, opt.exclude].some(value => typeof value !== 'string' || value.length > 300) ||
    (opt.directory && !safePath(opt.directory)) ||
    [opt.opened, opt.caseSensitive, opt.wholeWord, opt.regex].some(value => typeof value !== 'boolean') ||
    (opt.replacement !== undefined && (typeof opt.replacement !== 'string' || opt.replacement.length > 500 || opt.replacement.includes('\0'))) ||
    !Array.isArray(opt.tabs) || opt.tabs.length > 500 || opt.tabs.some(tab => !tab || typeof tab.path !== 'string' || tab.path.length > 4096 ||
      !safePath(tab.path) || sensitive(tab.path) || (tab.draft !== undefined && (!tab.draft ||
        typeof tab.draft.version !== 'string' || typeof tab.draft.text !== 'string' ||
        tab.draft.text.includes('\0') || Buffer.byteLength(tab.draft.text) > 1048576)))) throw new ProjectError('searchScopeError');
  return opt;
}

export function pathFilter(options: SearchOptions) {
  function patterns(source: string) {
    const list = source.split(',').map(p => p.trim()).filter(Boolean);
    if (list.length > 16 || list.some(p => /[(){}!\\]/.test(p) || p.split('/').includes('..'))) {
      throw new ProjectError('searchScopeError');
    }
    return (path: string) => list.some(glob => {
      if (glob.endsWith('/')) return path.startsWith(glob);
      return matchesGlob(glob.includes('/') ? path : path.slice(path.lastIndexOf('/') + 1), glob);
    });
  }
  const include = patterns(options.include);
  const exclude = patterns(options.exclude);
  return (path: string) => (!options.include.trim() || include(path)) && !exclude(path);
}

function capture(template: string, match: RegExpMatchArray) {
  return template.replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (token, group: string) => {
    if (group === '$') return '$';
    if (group === '&') return match[0];
    if (group.startsWith('<')) return match.groups ? match.groups[group.slice(1, -1)] ?? '' : token;
    if (+group > 0 && +group < match.length) return match[+group] ?? '';
    if (group.length === 2 && +group[0]! > 0 && +group[0]! < match.length) return (match[+group[0]!] ?? '') + group[1];
    return token;
  });
}

export function matcher(query: string, options: SearchOptions) {
  const source = options.regex ? query : query.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
  const word = String.raw`[\p{L}\p{M}\p{N}\p{Pc}]`;
  const pattern = options.wholeWord ? '(?<!' + word + ')(?:' + source + ')(?!' + word + ')' : source;
  let expression: RegExp;
  try { expression = new RegExp(pattern, options.caseSensitive ? 'gmu' : 'gimu'); }
  catch { throw new ProjectError('invalidPattern'); }
  let previewBytes = 0;
  return (path: string, text: string, version: string, draft: boolean, room: number, skip = 0) => {
    const hits: FileMatch[] = [];
    let count = 0, line = 1, start = 0;
    const breaks = text.matchAll(/\r\n?|\n/g);
    let next = breaks.next().value;
    function position(offset: number) {
      while (next && next.index! + next[0].length <= offset) {
        line++;
        start = next.index! + next[0].length;
        next = breaks.next().value;
      }
      return { line, column: offset - start + 1 };
    }
    // matchAll advances by one Unicode code point for zero-length matches.
    for (const match of text.matchAll(expression)) {
      const from = match.index!;
      const before = match[0];
      // A CRLF pair has no intermediate caret position in the editor.
      if (!before && text[from - 1] === '\r' && text[from] === '\n') continue;
      count++;
      if (count <= skip || hits.length >= room) continue;
      const to = from + before.length;
      const first = position(from);
      const snippet = text.slice(Math.max(start, from - 30), Math.min(next?.index ?? text.length, from + 110));
      const end = position(to);
      const offset = Math.min(30, first.column - 1);
      const hit: FileMatch = { path, score: 0, ...first, endLine: end.line, endColumn: end.column, snippet,
        highlight: [offset, Math.min(snippet.length, offset + before.length)] };
      if (options.replacement !== undefined) {
        if (before.length > 65536 || (options.regex && options.replacement.includes('$') &&
          match.reduce((length, value) => Math.max(length, value?.length ?? 0), 0) * options.replacement.length > 2097152)) {
          throw new ProjectError('searchPreviewLimit');
        }
        const after = options.regex ? capture(options.replacement, match) : options.replacement;
        previewBytes += before.length + after.length;
        if (previewBytes > 1048576) throw new ProjectError('searchPreviewLimit');
        hit.edit = { before, after, from, to, version, draft };
      }
      hits.push(hit);
    }
    for (const hit of hits) hit.occurrences = count;
    return { hits, limited: count > skip + hits.length };
  };
}
