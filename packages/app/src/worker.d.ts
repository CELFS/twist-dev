declare module '*?worker' {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}

declare module 'monaco-editor/languages/features/typescript/lib/typescriptServices.js' {
  interface Node { parent: Node; name?: Node; expression?: Node }
  interface SourceFile extends Node {
    getLineAndCharacterOfPosition(offset: number): { line: number; character: number };
  }
  interface Span { start: number; length: number }
  export const typescript: {
    ScriptSnapshot: { fromString(text: string): object };
    JsxEmit: { Preserve: number };
    LanguageServiceMode: { Semantic: number };
    SemanticClassificationFormat: { TwentyTwenty: string };
    ClassificationType: Record<number, string>;
    classifier: { v2020: {
      TokenType: Record<number, string>;
      TokenModifier: { readonly: number };
      TokenEncodingConsts: { typeOffset: number };
    } };
    getEncodedSyntacticClassifications(token: { throwIfCancellationRequested(): void }, file: SourceFile, span: Span): { spans: number[] };
    getTokenAtPosition(file: SourceFile, offset: number): Node;
    isPartOfTypeNode(node: Node): boolean;
    isTypeOnlyImportOrExportDeclaration(node: Node): boolean;
    isPropertyAccessExpression(node: Node): boolean;
    isNewExpression(node: Node): boolean;
    isCallExpression(node: Node): boolean;
    OutliningSpanKind: { Code: string };
    createLanguageService(host: {
      getCompilationSettings(): object;
      getScriptFileNames(): string[];
      getScriptSnapshot(path: string): object | undefined;
      getScriptVersion(): string;
      getCurrentDirectory(): string;
      getDefaultLibFileName(): string;
      fileExists(path: string): boolean;
      readFile(path: string): string | undefined;
    }, registry: undefined, mode: number): {
      getProgram(): { getSourceFile(name: string): SourceFile | undefined } | undefined;
      getEncodedSemanticClassifications(name: string, span: Span, format: string): { spans: number[] };
      getOutliningSpans(name: string): { kind: string; textSpan: Span }[];
      dispose(): void;
    };
  };
}
