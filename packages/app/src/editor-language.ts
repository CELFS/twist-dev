import type { editor, languages } from 'monaco-editor/editor';

const dotenv: languages.IMonarchLanguage = {
  tokenizer: {
    root: [
      [/\s+/, ''],
      [/#.*$/, 'comment'],
      [/export(?=\s+[\w.-]+\s*=)/, 'keyword'],
      [/[\w.-]+(?=\s*=)/, 'variable'],
      [/=/, 'delimiter'],
      [/"/, 'string', '@quoted'],
      [/'/, 'string', '@literal'],
      [/\$\{[\w.-]+\}|\$\w+/, 'variable'],
      [/[^#"'$\s=]+/, 'string'],
    ],
    quoted: [
      [/\\./, 'string.escape'],
      [/\$\{[\w.-]+\}|\$\w+/, 'variable'],
      [/"/, 'string', '@pop'],
      [/[^"\\$]+|./, 'string'],
    ],
    literal: [
      [/'/, 'string', '@pop'],
      [/[^']+/, 'string'],
    ],
  },
};

const toml: languages.IMonarchLanguage = {
  tokenizer: {
    root: [
      [/^\s*\[\[?[^\]]+\]\]?(?=\s*(?:#|$))/, 'type'],
      [/#.*$/, 'comment'],
      [/[\w-]+(?=\s*=)|[a-zA-Z_-][\w-]*(?=\s*\.)/, 'key'],
      [/"""/, 'string', '@quoted'],
      [/'''/, 'string', '@literal'],
      [/"(?:[^"\\]|\\.)*"|'[^']*'/, 'string'],
      [/\b(?:true|false|inf|nan)\b/, 'keyword'],
      [/\d{4}-\d\d-\d\d(?:[Tt ][\d:.+-]+[Zz]?)?|\d\d:\d\d:\d\d(?:\.\d+)?/, 'number.date'],
      [/[+-]?(?:0[xob][\da-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?[\d_]+)?)/, 'number'],
      [/[=[\]{},.]/, 'delimiter'],
      [/\s+|[\w-]+/, ''],
    ],
    quoted: [
      [/"""/, 'string', '@pop'],
      [/\\./, 'string.escape'],
      [/[^"\\]+|./, 'string'],
    ],
    literal: [
      [/'''/, 'string', '@pop'],
      [/[^']+|./, 'string'],
    ],
  },
};

const makefile: languages.IMonarchLanguage = {
  includeLF: true,
  tokenizer: {
    root: [
      [/^\t[@+-]*/, 'keyword', '@recipe'],
      [/^\s*-?(?:include|sinclude|ifeq|ifneq|ifdef|ifndef|else|endif|define|endef|override|export|unexport|private|vpath)\b/, 'keyword'],
      [/[\w.-]+(?=\s*[:?!+]?=)/, 'variable'],
      [/[^#:\s=]+(?=\s*:(?![=]))/, 'type'],
      [/::?=?|[?!+]?=/, 'delimiter'],
      { include: '@common' },
      [/[^\s$#:=]+/, ''],
    ],
    recipe: [
      [/\n/, '', '@pop'],
      { include: '@common' },
      [/[^\s$#]+/, 'string'],
    ],
    common: [
      [/#.*/, 'comment'],
      [/\$\([^)\n]+\)|\$\{[^}\n]+\}|\$./, 'variable'],
      [/[ \t]+/, ''],
    ],
  },
};

async function componentLanguage(id: string, api: typeof languages) {
  const { conf, language } = await import('monaco-editor/languages/definitions/html/html.js');
  api.setLanguageConfiguration(id, conf);
  const { tokenizer } = language;
  // Reuse HTML tags and embedded script/style states, including their closing-tag handling.
  return {
    ...language,
    tokenizer: {
      ...tokenizer,
      root: [
        [id === 'vue' ? /\{\{.*?\}\}/ : /\{[^}]*\}/, 'variable'],
        [/[^<{]+|\{/, ''],
        ...tokenizer.root!,
      ],
      script: [
        [/lang\s*=\s*["']tsx?["']/, { token: 'attribute.value', switchTo: '@scriptWithCustomType.text/typescript' }],
        ...tokenizer.script!,
      ],
      style: [
        [/lang\s*=\s*["'](scss|less)["']/, { token: 'attribute.value', switchTo: '@styleWithCustomType.$1' }],
        ...tokenizer.style!,
      ],
    },
  } satisfies languages.IMonarchLanguage;
}

export function registerLanguages(api: typeof languages) {
  for (const [id, filenames, extensions, grammar] of [
    ['dotenv', ['.env'], ['.env'], dotenv],
    ['toml', [], ['.toml'], toml],
    ['makefile', ['Makefile', 'GNUmakefile', 'BSDmakefile'], ['.mk', '.mak', '.makefile'], makefile],
  ] as const) {
    api.register({ id, filenames: [...filenames], extensions: [...extensions] });
    api.setLanguageConfiguration(id, { comments: { lineComment: '#' } });
    api.setMonarchTokensProvider(id, grammar);
  }
  for (const id of ['vue', 'svelte']) {
    api.register({ id, extensions: ['.' + id] });
    api.registerTokensProviderFactory(id, { create: () => componentLanguage(id, api) });
  }
}

export function jsonQuickFix(model: editor.ITextModel, title: string, isCurrent: () => boolean): languages.CodeActionProvider {
  return {
    provideCodeActions(candidate, _, context, token) {
      if (candidate !== model || model.isDisposed() || token.isCancellationRequested || !isCurrent()) return;
      // The JSON worker reports TrailingComma as 519. Recheck the text while diagnostics catch up.
      const marker = context.markers.find(item => item.source === 'json' && item.code === '519');
      if (!marker || model.getValueInRange(marker) !== ',') return;
      const end = { lineNumber: marker.endLineNumber, column: marker.endColumn };
      const next = model.findNextMatch('\\S', end, true, true, null, false)?.range;
      if (!next || next.startLineNumber < end.lineNumber ||
        (next.startLineNumber === end.lineNumber && next.startColumn < end.column) ||
        !['}', ']'].includes(model.getValueInRange(next))) return;
      return {
        actions: [{
          title, kind: 'quickfix', diagnostics: [marker],
          edit: { edits: [{ resource: model.uri, versionId: model.getVersionId(), textEdit: { range: marker, text: '' } }] },
        }],
        dispose() {},
      };
    },
  };
}

// Extra filenames outside Monaco's extension lists. Only registered grammars can be selected.
const aliases: Record<string, string> = {
  '.pyi': 'python', '.pyw': 'python',
  '.zsh': 'shell', '.bashrc': 'shell', '.zshrc': 'shell', '.profile': 'shell', '.bash_profile': 'shell',
  '.jsonc': 'json', '.code-workspace': 'json', '.prettierrc.json': 'json',
  '.psm1': 'powershell', '.psd1': 'powershell', 'containerfile': 'dockerfile',
};

export function languageResolver(registered: languages.ILanguageExtensionPoint[]) {
  const ids = new Set(registered.map(def => def.id));
  const names = new Map<string, string>();
  const suffixes = new Map<string, string>();
  for (const def of registered) {
    for (const name of def.filenames ?? []) names.set(name.toLowerCase(), def.id);
    for (const ext of def.extensions ?? []) suffixes.set(ext.toLowerCase(), def.id);
  }
  for (const [name, id] of Object.entries(aliases)) {
    if (ids.has(id)) (name.startsWith('.') ? suffixes : names).set(name, id);
  }
  const firstLines = registered.flatMap(def => def.firstLine ? [{ re: new RegExp(def.firstLine), id: def.id }] : []);
  return (path: string, text: string) => {
    const name = path.split('/').at(-1)!.toLowerCase();
    if (names.has(name)) return names.get(name)!;
    if (/^\.env[.-]/.test(name) && ids.has('dotenv')) return 'dotenv';
    if (/^(dockerfile|containerfile)\./.test(name) && ids.has('dockerfile')) return 'dockerfile';
    if (/^(?:gnu|bsd)?makefile\./.test(name) && ids.has('makefile')) return 'makefile';
    for (let index = name.indexOf('.'); index >= 0; index = name.indexOf('.', index + 1)) {
      const language = suffixes.get(name.slice(index));
      if (language) return language;
    }
    const first = text.slice(0, 256).split(/\r?\n/, 1)[0]!;
    if (/^#!.*\b(?:python|pypy)[\d.]*\b/.test(first) && ids.has('python')) return 'python';
    if (/^#!.*\b(?:sh|bash|zsh|ksh)\b/.test(first) && ids.has('shell')) return 'shell';
    return firstLines.find(({ re }) => re.test(first))?.id ?? 'plaintext';
  };
}
