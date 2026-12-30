import { typescript as ts, type SourceFile } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';
import { remoteScripts } from './script-channel.ts';
import { scriptDefinition } from './script-definition.ts';
import { scriptTokens } from './script-tokens.ts';
import { scriptIssues } from './script-issues.ts';

type Service = ReturnType<typeof ts.createLanguageService>;
const flow = new Set(['if', 'else', 'switch', 'case', 'default', 'for', 'do', 'while', 'break', 'continue',
  'return', 'throw', 'try', 'catch', 'finally', 'await', 'yield', 'import', 'export', 'from', 'new', 'delete']);

function symbolRole(encoded: number) {
  const { TokenType, TokenModifier, TokenEncodingConsts } = ts.classifier.v2020;
  switch (TokenType[(encoded >> TokenEncodingConsts.typeOffset) - 1]) {
    case 'class': case 'interface': case 'enum': case 'namespace': case 'type': case 'typeParameter': return 'type';
    case 'member': case 'function': return 'function';
    case 'enumMember': return 'constant';
    case 'variable': return encoded & (1 << TokenModifier.readonly) ? 'constant' : 'variable';
    case 'parameter': case 'property': return 'variable';
  }
}

// Imported and global symbols may have no local declaration. Use their syntax at the reference.
function referenceRole(file: SourceFile, start: number) {
  const node = ts.getTokenAtPosition(file, start);
  if (ts.isPartOfTypeNode(node) || ts.isTypeOnlyImportOrExportDeclaration(node.parent)) return 'type';
  const target = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
  if (target.parent.expression === target) {
    if (ts.isNewExpression(target.parent)) return 'type';
    if (ts.isCallExpression(target.parent)) return 'function';
  }
  return 'variable';
}

function highlight(service: Service, name: string, text: string) {
  const file = service.getProgram()?.getSourceFile(name);
  if (!file) return null;
  const span = { start: 0, length: text.length };
  const symbols = service.getEncodedSemanticClassifications(name, span, ts.SemanticClassificationFormat.TwentyTwenty).spans;
  const syntax = ts.getEncodedSyntacticClassifications({ throwIfCancellationRequested() {} }, file, span).spans;
  const data: number[] = [];
  let previousLine = 0, previousColumn = 0, symbol = 0;
  // Both streams contain ordered triples of UTF-16 offset, length and classification.
  // The syntax stream can omit references, for example in a parameter initializer.
  for (let i = 0; i < syntax.length || symbol < symbols.length;) {
    const start = Math.min(syntax[i] ?? Infinity, symbols[symbol] ?? Infinity);
    const length = syntax[i] === start ? syntax[i + 1]! : symbols[symbol + 1]!;
    const kind = syntax[i] === start ? ts.ClassificationType[syntax[i + 2]!] : undefined;
    let role: typeof scriptTokens[number] | undefined;
    if (kind === 'parameterName') role = 'variable';
    else if (symbols[symbol] === start) role = symbolRole(symbols[symbol + 2]!);
    if (syntax[i] === start) i += 3;
    if (symbols[symbol] === start) symbol += 3;
    if (!role) {
      switch (kind) {
        case 'keyword':
          if (flow.has(text.slice(start, start + length))) role = 'keyword.flow';
          break;
        case 'identifier': role = referenceRole(file, start); break;
        case 'jsxAttribute': role = 'variable'; break;
        case 'jsxOpenTagName': case 'jsxCloseTagName': case 'jsxSelfClosingTagName': role = 'tag'; break;
        case 'jsxText': case 'jsxAttributeStringLiteralValue':
          if (!/[\r\n]/.test(text.slice(start, start + length))) role = kind === 'jsxText' ? 'jsxText' : 'string';
          break;
      }
    }
    if (!role) continue;
    const { line, character } = file.getLineAndCharacterOfPosition(start);
    data.push(line - previousLine, line === previousLine ? character - previousColumn : character,
      length, scriptTokens.indexOf(role), 0);
    previousLine = line;
    previousColumn = character;
  }
  return new Uint32Array(data);
}

function ranges(service: Service, name: string, text: string) {
  const spans: [number, number][] = [];
  for (const { kind, textSpan } of service.getOutliningSpans(name)) {
    if (kind !== ts.OutliningSpanKind.Code) continue;
    const { start, length } = textSpan;
    const end = start + length;
    if (text[end - 1] !== '}' && text[end - 1] !== ']') continue;
    if (/[\r\n]/.test(text.slice(start, end))) spans.push([start, end]);
  }
  return spans;
}

// Only the current buffer is available to the syntax service. No project or library resolution.
function analyze(name: string, text: string, folding: boolean) {
  const snapshot = ts.ScriptSnapshot.fromString(text);
  const service = ts.createLanguageService({
    getCompilationSettings: () => ({ allowJs: true, noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve }),
    getScriptFileNames: () => [name],
    getScriptSnapshot: path => path === name ? snapshot : undefined,
    getScriptVersion: () => '1',
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '',
    fileExists: path => path === name,
    readFile: () => undefined,
  }, undefined, ts.LanguageServiceMode.Semantic);
  try {
    let spans = null, tokens = null;
    try { if (folding) spans = ranges(service, name, text); } catch {}
    try { tokens = highlight(service, name, text); } catch {}
    const syntax = folding ? scriptIssues(service.getSyntacticDiagnostics(name)) : [];
    return { spans, tokens, syntax };
  } finally { service.dispose(); }
}

self.onmessage = ({ data }) => {
  const { version, name, text, folding, port } = data;
  if (port) {
    void scriptDefinition(name, text, data.offset, remoteScripts(port))
      .then(result => self.postMessage(result), () => self.postMessage(undefined));
    return;
  }
  const { spans, tokens, syntax } = analyze(name, text, folding);
  self.postMessage({ version, spans, tokens, syntax }, { transfer: tokens ? [tokens.buffer] : [] });
};
