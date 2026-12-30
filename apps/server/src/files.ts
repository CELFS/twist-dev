import { constants, fstatSync, ftruncateSync, lstatSync, writeSync, type BigIntStats } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileRequest } from '@twist/types';
import { git, digest, noLinks, ProjectError, repository } from './directories.ts';
import { safePath, sensitive, type Checkout } from './git/changes.mjs';

function permitted(path: string) {
  return safePath(path) && (!sensitive(path) || path === '.env.local');
}

export function revision(path: string, stat: BigIntStats) {
  if (!stat.isFile() || stat.nlink !== 1n) throw new ProjectError('protectedFile');
  return digest([path, ...[stat.dev, stat.ino, stat.ctimeNs, stat.size].map(String)]);
}

function replace(fd: number, data: Buffer) {
  for (let offset = 0; offset < data.length;) {
    const count = writeSync(fd, data, offset, data.length - offset, offset);
    if (!count) throw new ProjectError('fileFailed');
    offset += count;
  }
  ftruncateSync(fd, data.length);
}

async function checkEnvironment(root: string) {
  try {
    await repository(root);
    await git(root, 'check-ignore', '--quiet', '--', '.env.local');
    if (!(await git(root, 'ls-files', '--', '.env.local'))) return;
  } catch {}
  throw new ProjectError('protectedFile');
}

export async function projectFiles(project: Checkout, request: FileRequest, signal: AbortSignal) {
  const { action, path } = request;
  if (!((action === 'list' || action === 'locate') && !path) && !permitted(path)) throw new ProjectError('protectedFile');
  if (action === 'locate' && sensitive(path)) throw new ProjectError('protectedFile');
  await project.verify();
  const target = join(project.path, path);
  if (await realpath(target) !== target) throw new ProjectError('protectedFile');
  if (action === 'locate') {
    const stat = await lstat(target, { bigint: true });
    if (!stat.isDirectory()) revision(target, stat);
    await project.verify();
    return { directory: stat.isDirectory() };
  }
  if (path === '.env.local') await checkEnvironment(project.path);
  if (action === 'list') {
    const entries = await readdir(target, { withFileTypes: true });
    await project.verify();
    return entries.filter(e => (e.isFile() || e.isDirectory()) && permitted(path ? path + '/' + e.name : e.name))
      .map(e => ({ name: e.name, directory: e.isDirectory() }))
      .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
  }

  const flags = action === 'save' ? constants.O_RDWR : constants.O_RDONLY;
  const file = await open(target, flags | noLinks | constants.O_NONBLOCK);
  try {
    const version = revision(target, await file.stat({ bigint: true }));
    if (action === 'read' && request.version === version) return { version };
    if (action === 'save' && request.version !== version) throw new ProjectError('diskChanged');
    const data = await file.readFile({ signal });
    if (data.includes(0)) throw new ProjectError('binaryFile');
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); }
    catch { throw new ProjectError('binaryFile'); }
    await project.verify();
    if (await realpath(target) !== target) throw new ProjectError('protectedFile');
    if (path === '.env.local' && action === 'save') await checkEnvironment(project.path);
    const current = () => revision(target, lstatSync(target, { bigint: true }));
    signal.throwIfAborted();
    if (version !== current()) throw new ProjectError('diskChanged');
    if (action === 'read') return { text, version };
    if (request.text.includes('\0') || /[\uD800-\uDFFF]/u.test(request.text)) throw new ProjectError('binaryFile');
    const bom = data.subarray(0, 3).equals(Buffer.from('\ufeff')) ? '\ufeff' : '';
    const next = Buffer.from(bom + request.text);
    // Keep the inode, permissions and extended attributes. Never write a second copy of environment data to disk.
    if (revision(target, fstatSync(file.fd, { bigint: true })) !== version) throw new ProjectError('diskChanged');
    try {
      replace(file.fd, next);
      await file.sync();
    } catch (error) {
      if (current() === revision(target, fstatSync(file.fd, { bigint: true }))) replace(file.fd, data);
      throw error;
    }
    const saved = revision(target, fstatSync(file.fd, { bigint: true }));
    if (saved !== current()) throw new ProjectError('diskChanged');
    const check = Buffer.alloc(next.length);
    let offset = 0;
    while (offset < check.length) {
      const { bytesRead } = await file.read(check, offset, check.length - offset, offset);
      if (!bytesRead) throw new ProjectError('diskChanged');
      offset += bytesRead;
    }
    const final = fstatSync(file.fd, { bigint: true });
    if (saved !== current() || saved !== revision(target, final) || BigInt(next.length) !== final.size || !next.equals(check)) {
      throw new ProjectError('diskChanged');
    }
    return { version: saved };
  } finally {
    await file.close();
  }
}
