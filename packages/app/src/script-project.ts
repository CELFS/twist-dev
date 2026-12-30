import { typescript as ts, type FileHost, type CompilerOptions } from 'monaco-editor/languages/features/typescript/lib/typescriptServices.js';

export type ScriptRead = (path: string) => Promise<string | undefined>;
const root = '/workspace/';

export function scriptPath(name: string) {
  const path = name.startsWith(root) ? name.slice(root.length) : name;
  if (!path || /[\\:\0]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) return;
  return path;
}

export async function scriptConfig(path: string, read: ScriptRead) {
  const names = /\.[cm]?jsx?$/i.test(path) ? ['tsconfig.json', 'jsconfig.json'] : ['tsconfig.json'];
  let dir = path;
  while (dir) {
    dir = dir.slice(0, dir.lastIndexOf('/') + 1);
    for (const file of names) {
      const name = dir + file;
      const source = await read(name);
      if (source !== undefined) return { name, source, dir };
    }
    dir = dir.slice(0, -1);
  }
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

  const config = await scriptConfig(path, load);
  let options: CompilerOptions = {};
  if (config) {
    const { name, source, dir } = config;
    const json = ts.parseConfigFileTextToJson(root + name, source).config ?? {};
    options = await lookup(host => ts.parseJsonConfigFileContent(json, {
      ...host, useCaseSensitiveFileNames: true, readDirectory: () => [],
    }, root + dir, {}, root + name).options);
  }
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

  async function declaration(from: string, name: string, type: boolean) {
    const file = type ? (await lookup(host => ts.resolveTypeReferenceDirective(name, root + from, settings, host)))
      .resolvedTypeReferenceDirective?.resolvedFileName : ts.resolvePath(root + from.slice(0, from.lastIndexOf('/') + 1), name);
    const key = file && scriptPath(file);
    if (!key || !/\.d\.[cm]?ts$/i.test(key)) return;
    const source = await load(key);
    if (source !== undefined) files.set(key, source);
  }

  function host() {
    const snapshot = new Map([...cache, ...files]);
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
  return { files, options, resolve, declaration, host, service };
}
