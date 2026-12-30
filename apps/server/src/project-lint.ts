import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { LintResult } from '@twist/types';
import { identity, ProjectError } from './directories.ts';
import { projectFiles } from './files.ts';
import { safePath, sensitive, type Checkout } from './git/changes.mjs';

const flat = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map(ext => 'eslint.config.' + ext);
const legacy = ['.eslintrc.js', '.eslintrc.cjs', '.eslintrc.yaml', '.eslintrc.yml', '.eslintrc.json', '.eslintrc'];

async function localFile(root: string, file: string) {
  try {
    const actual = await realpath(file);
    const path = relative(root, actual).split(sep).join('/');
    if (!safePath(path) || sensitive(path) || !(await lstat(actual)).isFile()) throw new ProjectError('protectedFile');
    return actual;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function localLint(root: string, file: string) {
  let bin: string | undefined;
  let config: string | undefined;
  let modern = false;
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    bin ??= await localFile(root, join(dir, 'node_modules/eslint/bin/eslint.js'));
    if (!config) {
      for (const name of [...flat, ...legacy]) {
        config = await localFile(root, join(dir, name));
        if (config) { modern = flat.includes(name); break; }
      }
    }
    if (bin && config || dir === root) break;
  }
  return { bin, config, modern };
}

async function lint(root: string, path: string, text: string, signal: AbortSignal): Promise<LintResult> {
  const file = join(root, path);
  const { bin, config, modern } = await localLint(root, file);
  if (!bin || !config) return { state: 'lintUnavailable' };
  if (!bin.endsWith(join('node_modules', 'eslint', 'bin', 'eslint.js'))) throw new ProjectError('protectedFile');
  signal.throwIfAborted();
  // Pin both the executable and config to this project. Never search PATH or run a package manager.
  const args = [bin, modern ? '--no-config-lookup' : '--no-eslintrc', '--config', config,
    '--stdin', '--stdin-filename', file, '--format', 'json'];
  return new Promise(resolve => {
    const child = execFile(process.execPath, args, {
      cwd: dirname(config), signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, ESLINT_USE_FLAT_CONFIG: String(modern) },
    }, (error, stdout) => {
      if (error && error.code !== 1) return resolve({ state: 'lintFailed' });
      try {
        const [result] = JSON.parse(stdout);
        if (result.filePath !== file || !Array.isArray(result.messages)) throw new Error();
        const messages = result.messages.map(({ line, column, endLine, endColumn, ruleId, severity, message }: Record<string, unknown>) => {
          if ((severity !== 1 && severity !== 2) || typeof message !== 'string') throw new Error();
          return { line: Number(line) || 1, column: Number(column) || 1, endLine: Number(endLine) || undefined,
            endColumn: Number(endColumn) || undefined, ruleId: typeof ruleId === 'string' ? ruleId : undefined, severity, message };
        });
        resolve({ state: 'lintActive', messages });
      } catch { resolve({ state: 'lintFailed' }); }
    });
    child.stdin?.on('error', () => resolve({ state: 'lintFailed' }));
    child.stdin?.end(text);
  });
}

// One challenge per registered checkout, scoped to the lifetime of this service.
export function projectLint() {
  const grants = new Map<number, { key: string; token: string; allowed: boolean }>();
  return async (project: Checkout, path: string, text: string, consent: string, signal: AbortSignal): Promise<LintResult> => {
    if (!safePath(path) || sensitive(path) || !/\.[jt]sx?$/i.test(path) || path.split('/').includes('node_modules') ||
      Buffer.byteLength(text) > 2 * 1024 * 1024 || text.includes('\0')) throw new ProjectError('protectedFile');
    await project.verify();
    const key = JSON.stringify([project.path, await identity(project.path), project.gitKey]);
    let grant = grants.get(project.id);
    if (grant?.key !== key) {
      grant = { key, token: randomBytes(24).toString('hex'), allowed: false };
      grants.set(project.id, grant);
    }
    if (!grant.allowed && consent !== grant.token) return { state: 'lintPermission', token: grant.token };
    await projectFiles(project, { action: 'read', path, version: '' }, signal);
    signal.throwIfAborted();
    grant.allowed = true;
    const result = await lint(project.path, path, text, signal);
    await project.verify();
    return result;
  };
}
