import { typescript as ts, type FileHost, type CompilerOptions } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';

export type ScriptRead = (path: string) => Promise<string | undefined>;
const root = '/workspace/';

export function scriptPath(name: string) {
  const path = name.startsWith(root) ? name.slice(root.length) : name;
  if (!path || /[\\:\0]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) return;
  return path;
}

export async function scriptProject(path: string, text: string, read: ScriptRead) {
  const files = new Map([[path, text]]);
  const cache = new Map<string, string | undefined>(files);
  async function load(name: string) {
    if (!cache.has(name)) cache.set(name, await read(name));
    return cache.get(name);
  }

  // TypeScript probes synchronously. Replay a lookup only when it needs another project file.
  async function lookup<T>(run: (host: FileHost) => T): Promise<T> {
    for (;;) {
      let missing: string | undefined;
      function readFile(name: string) {
        const key = scriptPath(name);
        if (!key || !/\.(?:json|[cm]?[jt]sx?)$/i.test(key)) return;
        if (!cache.has(key)) {
          missing = key;
          throw new Error('readFile');
        }
        return cache.get(key);
      }
      const host = { readFile, fileExists: (name: string) => readFile(name) !== undefined };
      try {
        const result = run(host);
        if (!missing) return result;
      } catch (error) {
        if (!missing) throw error;
      }
      await load(missing);
    }
  }

  async function config(): Promise<CompilerOptions> {
    let dir = path;
    while (dir) {
      dir = dir.slice(0, dir.lastIndexOf('/') + 1);
      const name = dir + 'tsconfig.json';
      const source = await load(name);
      if (source !== undefined) {
        const json = ts.parseConfigFileTextToJson(root + name, source).config ?? {};
        return lookup(host => ts.parseJsonConfigFileContent(json, {
          ...host, useCaseSensitiveFileNames: true, readDirectory: () => [],
        }, root + dir, {}, root + name).options);
      }
      dir = dir.slice(0, -1);
    }
    return {};
  }
  const options = await config();
  const settings = { moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve,
    ...options, allowJs: true, noLib: true, types: [] };

  async function resolve(from: string, specifier: string) {
    const resolved = await lookup(host => ts.resolveModuleName(specifier, root + from, settings, host).resolvedModule);
    const key = resolved && scriptPath(resolved.resolvedFileName);
    if (!key || !/\.[cm]?[jt]sx?$/i.test(key)) return;
    const source = await load(key);
    if (source === undefined) return;
    files.set(key, source);
    return key;
  }

  function host() {
    const snapshot = new Map(cache);
    const names = [...files.keys()];
    function readFile(name: string) {
      const key = scriptPath(name);
      return key ? snapshot.get(key) : undefined;
    }
    return {
      getCompilationSettings: () => settings,
      getScriptFileNames: () => names,
      getScriptSnapshot(name: string) {
        const source = readFile(name);
        return source === undefined ? undefined : ts.ScriptSnapshot.fromString(source);
      },
      getScriptVersion: () => '1',
      getCurrentDirectory: () => root,
      getDefaultLibFileName: () => '',
      fileExists: (name: string) => readFile(name) !== undefined,
      readFile,
    };
  }
  function service() {
    return ts.createLanguageService(host(), undefined, ts.LanguageServiceMode.Semantic);
  }
  return { files, options, resolve, host, service };
}
