declare module '*?worker' {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}

declare module 'monaco-editor/languages/features/typescript/lib/lib.js' {
  export const libFileMap: Record<string, string>;
}

declare module 'monaco-editor/languages/features/typescript/lib/typescriptServices.js' {
  interface Node {
    parent: Node; name?: Node; expression?: Node; left?: Node; right?: Node; propertyName?: Node; moduleSpecifier?: Node; exportClause?: Node;
    text?: string; end: number; getStart(): number;
    type?: Node; typeName?: Node; argument?: Node; literal?: Node;
  }
  interface ScriptSymbol { declarations?: Node[] }
  interface Checker {
    getSymbolAtLocation(node: Node): ScriptSymbol | undefined;
    getExportSpecifierLocalTargetSymbol(node: Node): ScriptSymbol | undefined;
    getShorthandAssignmentValueSymbol(node: Node): ScriptSymbol | undefined;
    getExportsOfModule(symbol: ScriptSymbol): (ScriptSymbol & { name: string })[];
  }
  interface SourceFile extends Node {
    statements: Node[];
    getLineAndCharacterOfPosition(offset: number): { line: number; character: number };
  }
  interface Span { start: number; length: number }
  interface FileHost {
    readFile(name: string): string | undefined;
    fileExists(name: string): boolean;
  }
  interface CompilerOptions {
    target?: number; lib?: string[]; noLib?: boolean; types?: string[];
    [key: string]: unknown;
  }
  interface Diagnostic {
    start?: number; length?: number; category: number; code: number; messageText: unknown;
  }
  export const typescript: {
    DiagnosticCategory: { Error: number; Warning: number };
    flattenDiagnosticMessageText(message: unknown, newline: string): string;
    preProcessFile(source: string, imports: boolean, js: boolean): { importedFiles: { fileName: string }[]; referencedFiles: { fileName: string }[]; typeReferenceDirectives: { fileName: string }[] };
    ScriptTarget: { Latest: number };
    createSourceFile(name: string, source: string, target: number): SourceFile;
    getJSXImplicitImportBase(options: object, file: SourceFile): string | undefined;
    getJSXRuntimeImport(base: string | undefined, options: object): string | undefined;
    getDefaultLibFileName(options: object): string;
    ModuleResolutionKind: { Bundler: number };
    parseConfigFileTextToJson(name: string, text: string): { config?: object };
    parseJsonConfigFileContent(json: object, host: FileHost & { useCaseSensitiveFileNames: boolean; readDirectory(): string[] },
      directory: string, options: object, name: string): { options: CompilerOptions };
    resolvePath(base: string, path: string): string;
    resolveTypeReferenceDirective(name: string, from: string, options: object, host: FileHost): { resolvedTypeReferenceDirective?: { resolvedFileName?: string } };
    resolveModuleName(specifier: string, from: string, options: object, host: FileHost): { resolvedModule?: { resolvedFileName: string } };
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
    getTouchingPropertyName(file: SourceFile, offset: number): Node;
    isIdentifier(node: Node): boolean;
    isModuleSpecifierLike(node: Node): boolean;
    isStringLiteralLike(node: Node): boolean;
    isLiteralTypeNode(node: Node): boolean;
    isImportTypeNode(node: Node): boolean;
    isQualifiedName(node: Node): boolean;
    isImportDeclaration(node: Node): boolean;
    isExportDeclaration(node: Node): boolean;
    isImportClause(node: Node): boolean;
    isNamespaceImport(node: Node): boolean;
    isNamespaceExport(node: Node): boolean;
    isImportOrExportSpecifier(node: Node): boolean;
    isExportAssignment(node: Node): boolean;
    isExportSpecifier(node: Node): boolean;
    isShorthandPropertyAssignment(node: Node): boolean;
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
      getSyntacticDiagnostics(name: string): Diagnostic[];
      getSemanticDiagnostics(name: string): Diagnostic[];
      getReferencesAtPosition(name: string, offset: number): { fileName: string; textSpan: Span }[] | undefined;
      getDefinitionAtPosition(name: string, offset: number): { fileName: string; textSpan: Span; kind: string; failedAliasResolution?: boolean }[] | undefined;
      getProgram(): { getTypeChecker(): Checker; getSourceFile(name: string): SourceFile | undefined } | undefined;
      getEncodedSemanticClassifications(name: string, span: Span, format: string): { spans: number[] };
      getOutliningSpans(name: string): { kind: string; textSpan: Span }[];
      dispose(): void;
    };
  };
}
