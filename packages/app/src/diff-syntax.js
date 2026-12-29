import { editor } from 'monaco-editor/editor';
import { TokenizationRegistry } from 'monaco-editor/editor/common/languages.js';
import { TokenMetadata } from 'monaco-editor/editor/common/encodedTokenAttributes.js';
import { languageFor, watchEditorTheme } from './code-editor';

// Paint only the text between search marks. Never reconstruct source text from HTML.
function paint(line, tokens, prefix) {
  let offset = 0, token = 0;
  for (const node of [...line.childNodes]) {
    const text = node.textContent;
    const end = offset + text.length;
    if (node.nodeType === Node.TEXT_NODE) {
      const fragment = document.createDocumentFragment();
      if (!offset && prefix) fragment.append(text.slice(0, prefix));
      for (let pos = Math.max(prefix, offset); pos < end;) {
        while (token + 2 < tokens.length && prefix + tokens[token + 2] <= pos) token += 2;
        const stop = Math.min(end, prefix + (tokens[token + 2] ?? Infinity));
        const part = document.createElement('span');
        part.className = TokenMetadata.getClassNameFromMetadata(tokens[token + 1]);
        part.textContent = text.slice(pos - offset, stop - offset);
        fragment.append(part);
        pos = stop;
      }
      node.replaceWith(fragment);
    }
    offset = end;
  }
}

function renderer(pages, pageSize, grammar) {
  const cache = new WeakMap();
  function tokenize(page) {
    const data = pages.get(page);
    if (!data) return;
    if (cache.has(data)) return cache.get(data);
    // Keep before/after states separate so removed code cannot change the new side.
    const previous = tokenize(page - 1);
    let old = previous?.old, next = previous?.next;
    const lines = data.rows.map(([kind, text, number, before]) => {
      if (kind === 'hunk') old = next = undefined;
      if (!['added', 'removed', 'context'].includes(kind)) return;
      const prefix = number || before ? 1 : 0;
      const code = text.slice(prefix).replace(/\r?\n$/, '');
      const read = state => grammar.tokenizeEncoded(code, text.endsWith('\n'), state ?? grammar.getInitialState());
      const left = kind !== 'added' ? read(old) : undefined;
      const right = kind !== 'removed' ? (left && old === next ? left : read(next)) : undefined;
      if (left) old = left.endState;
      if (right) next = right.endState;
      return { tokens: (right ?? left).tokens, prefix };
    });
    const result = { lines, old, next };
    cache.set(data, result);
    return result;
  }
  return (line, index) => {
    const syntax = tokenize(Math.floor(index / pageSize))?.lines[index % pageSize];
    if (syntax?.tokens.length) paint(line, syntax.tokens, syntax.prefix);
  };
}

export async function diffSyntax(path, first, pages, signal, update) {
  const sample = first.rows.find(row => row[2] === 1 || row[3] === 1);
  const language = languageFor(path, sample?.[1].slice(1) ?? '');
  if (language === 'plaintext') return;
  const stop = watchEditorTheme();
  signal.addEventListener('abort', stop, { once: true });
  // Load Monaco's token styles even when the first tab is a diff. JSON registers on language activation.
  if (language === 'json' && !TokenizationRegistry.get(language)) editor.createModel('', language).dispose();
  await editor.colorize('', language, {});
  if (signal.aborted) return;
  function refresh() {
    const grammar = TokenizationRegistry.get(language);
    if (grammar) update(renderer(pages, first.pageSize, grammar));
  }
  const listener = TokenizationRegistry.onDidChange(event => {
    if (event.changedColorMap || event.changedLanguages.includes(language)) refresh();
  });
  signal.addEventListener('abort', () => listener.dispose(), { once: true });
  refresh();
}
