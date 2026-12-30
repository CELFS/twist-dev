import { typescript as ts, type Diagnostic } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';

export function scriptIssues(diagnostics: Diagnostic[]) {
  const { Warning, Error } = ts.DiagnosticCategory;
  return diagnostics.flatMap(({ category, start, length, code, messageText }) => {
    if (start === undefined || category !== Warning && category !== Error) return [];
    return [{ start, length: length ?? 0, warning: category === Warning, code: String(code),
      message: ts.flattenDiagnosticMessageText(messageText, '\n') }];
  });
}

export type ScriptIssue = ReturnType<typeof scriptIssues>[number];
