import { typescript as ts } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';
import { libFileMap } from 'monaco-editor/languages/features/typescript/lib/lib.js';
import { scriptConfig, scriptPath, scriptProject, type ScriptRead } from './script-project.ts';
import { searchByteLimit } from '@twist/core';
import { scriptIssues } from './script-issues.ts';

const library = '/lib/';

async function language(path: string, text: string, read: ScriptRead, roots: Map<string, string>) {
  const project = await scriptProject(path, text, read);
  const { files, options, resolve } = project;
  for (const [name, source] of roots) files.set(name, source);
  for (const type of options.types ?? []) await project.declaration(path, type, true);
  // Map iteration visits newly resolved imports once, including re-exports and cycles.
  for (const [from, source] of files) {
    const { importedFiles, referencedFiles, typeReferenceDirectives } = ts.preProcessFile(source, true, /\.[cm]?jsx?$/i.test(from));
    for (const item of referencedFiles) await project.declaration(from, item.fileName, false);
    for (const item of typeReferenceDirectives) await project.declaration(from, item.fileName, true);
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
  // Keep the editor host able to parse JS roots even when the build excludes them.
  // TypeScript still applies checkJs and per-file directives to semantic diagnostics.
  const settings = { ...host.getCompilationSettings(), types: options.types, noLib: options.noLib };
  function readFile(name: string) {
    return name.startsWith(library) ? libFileMap[name.slice(library.length)] : host.readFile(name);
  }
  return ts.createLanguageService({
    ...host, readFile,
    getCompilationSettings: () => settings,
    getDefaultLibFileName: () => library + ts.getDefaultLibFileName(settings),
    getScriptSnapshot(name) {
      const source = readFile(name);
      return source === undefined ? undefined : ts.ScriptSnapshot.fromString(source);
    },
    fileExists: name => readFile(name) !== undefined,
  }, undefined, ts.LanguageServiceMode.Semantic);
}

export async function scriptTypes(path: string, text: string, read: ScriptRead) {
  const service = await language(path, text, read, new Map());
  try { return scriptIssues(service.getSemanticDiagnostics(path)); }
  finally { service.dispose(); }
}

export interface SymbolQuery { path: string; offset: number }
export interface ScriptLocation {
  path: string; lineNumber: number; column: number;
  issue?: { message: string; warning: boolean; source: string; code?: string };
}

export async function inspectScripts(paths: string[], read: ScriptRead, query?: SymbolQuery) {
  const cache = new Map<string, string | undefined>();
  let remaining = searchByteLimit;
  let exhausted = false;
  const encoder = new TextEncoder();
  const load: ScriptRead = async path => {
    if (cache.has(path)) return cache.get(path);
    if (exhausted) return;
    const text = await read(path);
    if (text !== undefined) {
      remaining -= encoder.encode(text).length;
      if (remaining < 0) { exhausted = true; return; }
    }
    cache.set(path, text);
    return text;
  };
  // Share a program only between roots with the same configuration. Imports can cross these groups.
  const groups = new Map<string | undefined, Map<string, string>>();
  const checked: string[] = [];
  for (const path of paths) {
    if (exhausted) break;
    const text = await load(path);
    if (text === undefined || encoder.encode(text).length > 2 * 1024 * 1024) continue;
    const config = (await scriptConfig(path, load))?.name;
    const roots = groups.get(config) ?? new Map<string, string>();
    roots.set(path, text);
    groups.set(config, roots);
    checked.push(path);
  }
  const results: ScriptLocation[] = [];
  const seen = new Set<string>();
  for (const roots of groups.values()) {
    const [path, text] = roots.entries().next().value!;
    const service = await language(path, text, load, roots);
    try {
      const program = service.getProgram()!;
      function add(path: string, start: number, issue?: ScriptLocation['issue']) {
        const file = program.getSourceFile(path);
        if (!file) return;
        const { line, character } = file.getLineAndCharacterOfPosition(start);
        results.push({ path, lineNumber: line + 1, column: character + 1, issue });
      }
      if (query) {
        const file = program.getSourceFile(query.path);
        if (!file) continue;
        const token = ts.getTouchingPropertyName(file, query.offset);
        if (!ts.isIdentifier(token) || query.offset < token.getStart() || query.offset > token.end) continue;
        // Start at the exported symbol so renamed imports also lead to other consumers.
        const definition = service.getDefinitionAtPosition(query.path, token.getStart())?.[0];
        const target = definition && !definition.failedAliasResolution && scriptPath(definition.fileName);
        const references = target && cache.has(target)
          ? service.getReferencesAtPosition(target, definition!.textSpan.start)
          : service.getReferencesAtPosition(query.path, token.getStart());
        for (const { fileName, textSpan } of references ?? []) {
          const name = scriptPath(fileName);
          if (!name || !cache.has(name)) continue;
          const key = name + ':' + textSpan.start;
          if (seen.has(key)) continue;
          seen.add(key);
          add(name, textSpan.start);
        }
      } else {
        for (const name of roots.keys()) {
          const diagnostics = [...service.getSyntacticDiagnostics(name), ...service.getSemanticDiagnostics(name)];
          for (const { start, code, message, warning } of scriptIssues(diagnostics))
            add(name, start, { source: 'ts', code, message, warning });
        }
      }
    } finally { service.dispose(); }
  }
  return { checked, results, exhausted };
}
