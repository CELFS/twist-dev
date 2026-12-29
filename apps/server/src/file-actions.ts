import { constants, fstatSync, linkSync, lstatSync, realpathSync, unlinkSync, type BigIntStats } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FileMutation } from '@twist/types';
import { noLinks, ProjectError } from './directories.ts';
import { openTarget } from './platform.ts';
import { revision } from './files.ts';
import { safePath, sensitive, type Checkout } from './git/changes.mjs';

function validate(path: string) {
  // The editor's exception for an ignored root .env.local never applies to tree actions.
  if (!safePath(path) || sensitive(path) || path.length > 512 || /^[a-z]:/i.test(path) ||
    /[\uD800-\uDFFF]/u.test(path) || path.split('/').some(part => part.startsWith('.') || !part.trim())) {
    throw new ProjectError('protectedFile');
  }
}

function canonical(path: string) {
  if (realpathSync.native(path) !== path) throw new ProjectError('protectedFile');
}

export async function inspectEntry(project: Checkout, path: string, reveal: boolean) {
  validate(path);
  await project.verify();
  const target = join(project.path, path);
  canonical(target);
  const stat = lstatSync(target, { bigint: true });
  if (!reveal) return { version: revision(target, stat) };
  if (!stat.isDirectory()) revision(target, stat);
  await openTarget(target, { timeout: 5000, reveal: true });
  return {};
}

function sameFile(path: string, stat: BigIntStats) {
  const current = lstatSync(path, { bigint: true });
  return stat.dev === current.dev && stat.ino === current.ino;
}

// Link first so even a racing destination cannot be replaced by rename().
function move(source: string, target: string, stat: BigIntStats) {
  linkSync(source, target);
  try {
    canonical(source);
    canonical(target);
    if (!sameFile(source, stat) || !sameFile(target, stat)) throw new ProjectError('fileActionChanged');
    unlinkSync(source);
  } catch (error) {
    if (sameFile(target, stat) && sameFile(source, stat)) unlinkSync(target);
    throw error;
  }
}

async function create(target: string, check: () => void, source?: FileHandle) {
  const out = await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noLinks, 0o600);
  try {
    const stat = fstatSync(out.fd, { bigint: true });
    try {
      if (source) {
        const buffer = Buffer.alloc(128 * 1024);
        let remaining = fstatSync(source.fd).size;
        while (remaining > 0) {
          check();
          const { bytesRead } = await source.read(buffer, 0, Math.min(remaining, buffer.length));
          if (!bytesRead) throw new ProjectError('fileActionChanged');
          await out.writeFile(buffer.subarray(0, bytesRead));
          remaining -= bytesRead;
        }
        await out.sync();
      }
      check();
      canonical(target);
      if (!sameFile(target, stat)) throw new ProjectError('fileActionChanged');
    } catch (error) {
      if (sameFile(target, stat)) unlinkSync(target);
      throw error;
    }
  } finally {
    await out.close();
  }
}

export async function changeFile(project: Checkout, request: FileMutation,
  guard: (paths: string[], work: (check: () => void) => Promise<void>) => Promise<void>) {
  if (request.projectVersion !== project.version) throw new ProjectError('outdated');
  const paths = request.action === 'create' ? [request.path] : [request.path, request.to];
  paths.forEach(validate);
  const target = join(project.path, paths.at(-1)!);
  try {
    await guard(paths, async check => {
      await project.verify();
      canonical(dirname(target));
      check();
      if (request.action === 'create') return create(target, check);
      const source = join(project.path, request.path);
      canonical(source);
      const stat = lstatSync(source, { bigint: true });
      if (revision(source, stat) !== request.version) throw new ProjectError('fileActionChanged');
      if (request.action === 'move') return move(source, target, stat);
      const file = await open(source, constants.O_RDONLY | noLinks | constants.O_NONBLOCK);
      try {
        const verify = () => {
          check();
          if (revision(source, fstatSync(file.fd, { bigint: true })) !== request.version || !sameFile(source, stat)) {
            throw new ProjectError('fileActionChanged');
          }
        };
        verify();
        await create(target, verify, file);
      } finally {
        await file.close();
      }
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ProjectError('fileExists');
    throw error;
  }
  return {};
}
