import type { languages } from 'monaco-editor/editor';

export const dotenv: languages.IMonarchLanguage = {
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
