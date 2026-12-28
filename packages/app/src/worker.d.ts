declare module '*?worker' {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}

declare module 'monaco-editor/languages/features/typescript/lib/typescriptServices.js' {
  export const typescript: {
    ScriptSnapshot: { fromString(text: string): object };
    JsxEmit: { Preserve: number };
    LanguageServiceMode: { Syntactic: number };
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
      getOutliningSpans(name: string): { kind: string; textSpan: { start: number; length: number } }[];
      dispose(): void;
    };
  };
}
