import { typescript as ts } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';
import { libFileMap } from 'monaco-editor/languages/features/typescript/lib/lib.js';
import { scriptProject, type ScriptRead } from './script-project.ts';
import { scriptIssues } from './script-issues.ts';

const library = '/lib/';

export async function scriptTypes(path: string, text: string, read: ScriptRead) {
  const project = await scriptProject(path, text, read);
  const { files, options, resolve } = project;
  // Map iteration visits newly resolved imports once, including re-exports and cycles.
  for (const [from, source] of files) {
    const { importedFiles } = ts.preProcessFile(source, true, /\.[cm]?jsx?$/i.test(from));
    const imports = new Set(importedFiles.map(item => item.fileName));
    if (/\.[jt]sx$/i.test(from)) {
      const file = ts.createSourceFile(from, source, ts.ScriptTarget.Latest);
      const runtime = ts.getJSXRuntimeImport(ts.getJSXImplicitImportBase(options, file), options);
      if (runtime) imports.add(runtime);
    }
    for (const name of imports) await resolve(from, name);
  }

  // Keep the project's libraries and target. Only the bundled compiler supplies standard declarations.
  const host = project.host();
  const settings = { ...host.getCompilationSettings(), ...options, noLib: options.noLib };
  function readFile(name: string) {
    return name.startsWith(library) ? libFileMap[name.slice(library.length)] : host.readFile(name);
  }
  const service = ts.createLanguageService({
    ...host, readFile,
    getCompilationSettings: () => settings,
    getDefaultLibFileName: () => library + ts.getDefaultLibFileName(settings),
    getScriptSnapshot(name) {
      const source = readFile(name);
      return source === undefined ? undefined : ts.ScriptSnapshot.fromString(source);
    },
    fileExists: name => readFile(name) !== undefined,
  }, undefined, ts.LanguageServiceMode.Semantic);
  try { return scriptIssues(service.getSemanticDiagnostics(path)); }
  finally { service.dispose(); }
}
