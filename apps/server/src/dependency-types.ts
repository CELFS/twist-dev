import { lstat, readlink, realpath } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { dependencyTypePath } from '@twist/core';
import { ProjectError } from './directories.ts';
import { projectFiles } from './files.ts';
import { safePath, sensitive, type Checkout } from './git/changes.mjs';

function protect(): never { throw new ProjectError('protectedFile'); }

// Only the package entry may be a link. Read physical files through the ordinary file checks.
export async function dependencyTypes(project: Checkout, path: string, version: string, signal: AbortSignal) {
  const match = dependencyTypePath(path);
  if (!match || !safePath(path) || sensitive(path)) protect();
  const { modules, name, file } = match;
  const metadata = file === 'package.json';
  const root = project.path;
  await project.verify();
  const entry = join(root, modules, name);
  const read = (path: string, version = '') => projectFiles(project, { action: 'read', path, version }, signal);
  if (await realpath(dirname(entry)) !== dirname(entry)) protect();
  if (!(await lstat(entry)).isSymbolicLink()) {
    return metadata ? packageInfo(await manifest(path)) : read(path, version);
  }

  const target = resolve(dirname(entry), await readlink(entry));
  const physical = relative(root, target).split(sep).join('/');
  const store = /^(.*?)node_modules\/\.pnpm\/([^/]+)\/node_modules\/(.+)$/.exec(physical);
  if (!store || !safePath(physical) || sensitive(physical) || store[3] !== name ||
    !modules.startsWith(store[1]!) || (store[1] && !store[1].endsWith('/')) ||
    await realpath(target) !== target || await realpath(entry) !== target) protect();

  async function manifest(path: string) {
    const data = await read(path);
    if (!('text' in data) || !data.text) protect();
    try { return JSON.parse(data.text); } catch { protect(); }
  }
  const owner = await manifest(modules.slice(0, -'node_modules'.length) + 'package.json');
  if (!['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].some(field =>
    Object.hasOwn(owner?.[field] ?? {}, name) && typeof owner[field][name] === 'string' && owner[field][name].trim())) protect();
  const info = await manifest(physical + '/package.json');
  if (info?.name !== name || typeof info.version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(info.version)) protect();
  const key = name.replace('/', '+') + '@' + info.version;
  if (store[2] !== key && !store[2]!.startsWith(key + '_')) protect();

  const result = metadata ? packageInfo(info) : await read(physical + '/' + file, version);
  if (await realpath(entry) !== target) protect();
  await project.verify();
  return { ...result, readOnly: true };
}

function packageInfo(info: Record<string, unknown>) {
  const { name, version, type, main, types, typings, typesVersions, exports, imports } = info;
  return { text: JSON.stringify({ name, version, type, main, types, typings, typesVersions, exports, imports }) };
}
