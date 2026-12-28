import type { editor } from 'monaco-editor/editor';

export function editorThemeName(preference: string | undefined, systemDark: boolean) {
  return preference === 'light' || (preference === 'system' && !systemDark) ? 'twist-light' : 'twist-dark';
}

export function editorTheme(dark: boolean): editor.IStandaloneThemeData {
  const color = (light: string, night: string) => dark ? night : light;
  const panel = color('#ffffff', '#151920');
  const surface = color('#f5f7fa', '#0d1015');
  const line = color('#dce2e9', '#2b333e');
  const ink = color('#171e29', '#e8edf4');
  const muted = color('#536074', '#a1aec0');
  const accent = color('#006853', '#6de3c3');
  const selected = color('#d8f6ee', '#173b34');
  const selection = color('#add6ff', '#264f78');
  const match = color('#0078d425', '#62b4ff35');
  const rules: editor.ITokenThemeRule[] = [];
  function tokens(foreground: string, ...names: string[]) {
    for (const token of names) rules.push({ token, foreground });
  }
  // Monarch calls capitalized identifiers types even in value positions. The script
  // service supplies the actual roles once the current buffer has been parsed.
  tokens(color('001080', '9CDCFE'), 'identifier.js', 'identifier.ts', 'type.identifier.js', 'type.identifier.ts',
    'variable', 'variable.parameter', 'attribute.name', 'string.key.json', 'key');
  tokens(color('0070C1', '4FC1FF'), 'constant');
  tokens(color('267F70', '4EC9B0'), 'type');
  tokens(color('795E26', 'DCDCAA'), 'function');
  tokens(color('0000FF', '569CD6'), 'keyword', 'keyword.json', 'tag', 'strong.md');
  tokens(color('AF00DB', 'C586C0'), 'keyword.flow');
  tokens(color('A31515', 'CE9178'), 'string', 'string.value.json', 'attribute.value', 'attribute.value.hex.css', 'variable.md');
  tokens(color('008000', '6A9955'), 'comment');
  tokens(color('098658', 'B5CEA8'), 'number', 'number.hex', 'attribute.value.number.css', 'attribute.value.unit.css');
  tokens(color('800000', 'D7BA7D'), 'tag.css', 'string.escape');
  tokens(color('811F3F', 'D16969'), 'regexp');
  tokens(color('171E29', 'CCCCCC'), 'delimiter', 'jsxText');
  return {
    base: dark ? 'vs-dark' : 'vs', inherit: true, rules,
    colors: {
      'editor.background': panel, 'editorGutter.background': panel, 'minimap.background': panel,
      'editor.foreground': color('#171e29', '#cccccc'), 'editorCursor.foreground': ink,
      'editorLineNumber.foreground': muted, 'editorLineNumber.activeForeground': ink,
      'editor.lineHighlightBackground': color('#f0f4f9', '#1e2530'), 'editor.lineHighlightBorder': '#00000000',
      'editorIndentGuide.background1': line, 'editorIndentGuide.activeBackground1': color('#8996a6', '#687585'),
      'editorBracketMatch.background': match, 'editorBracketMatch.border': accent,
      'editorBracketHighlight.foreground1': color('#825500', '#ffd700'),
      'editorBracketHighlight.foreground2': color('#9226a2', '#da70d6'),
      'editorBracketHighlight.foreground3': color('#005fc0', '#58b6ff'),
      'editor.selectionBackground': selection, 'editor.inactiveSelectionBackground': color('#e0e7f0', '#343e4b'),
      'editor.selectionHighlightBackground': match, 'editor.findRangeHighlightBackground': match,
      'editor.findMatchBackground': color('#91ddcc', '#225f58'), 'editor.findMatchBorder': accent,
      'editor.findMatchHighlightBackground': match, 'editorOverviewRuler.findMatchForeground': accent,
      'minimap.findMatchHighlight': accent, 'editorWidget.background': panel, 'editorWidget.foreground': ink,
      'editorWidget.border': line, 'widget.border': line, 'focusBorder': accent,
      'input.background': surface, 'input.foreground': ink, 'input.border': line,
      'inputOption.activeBackground': selected, 'inputOption.activeBorder': accent,
      'menu.background': panel, 'menu.foreground': ink, 'menu.border': line, 'menu.separatorBackground': line,
      'menu.selectionBackground': selected, 'menu.selectionForeground': accent,
      'quickInput.background': panel, 'quickInput.foreground': ink,
      'quickInputList.focusBackground': selected, 'quickInputList.focusForeground': accent,
      'diffEditor.insertedLineBackground': color('#14b84020', '#2ea04325'),
      'diffEditor.removedLineBackground': color('#ff22221c', '#f8514925'),
      'diffEditor.insertedTextBackground': color('#14b84033', '#2ea04340'),
      'diffEditor.removedTextBackground': color('#ff222232', '#f8514940'),
    },
  };
}
