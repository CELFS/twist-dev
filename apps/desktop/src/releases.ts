import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { open, readFile, rm, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { bundleVersion, newerBuild, releaseBuild, releaseName, releaseTag, type ReleaseBuild } from '@twist/core';

const run = promisify(execFile);
const repository = 'CELFS/twist-dev';
const maxZip = 512 * 1024 * 1024;
type Asset = { name: string; state: string; size: number; digest: string };
type Release = { tag_name: string; draft: boolean; prerelease: boolean; immutable: boolean; assets: Asset[] };
export type Candidate = { release: ReleaseBuild; url: string; size: number; sha256: string };

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid update');
}

async function request(url: string, timeout: number) {
  const signal = AbortSignal.timeout(timeout);
  let response = await fetch(url, { redirect: 'manual', signal });
  if (response.status === 302) {
    const target = new URL(response.headers.get('location')!);
    check(target.protocol === 'https:' && target.hostname === 'release-assets.githubusercontent.com' &&
      !target.port && !target.username && !target.password);
    response = await fetch(target, { redirect: 'error', signal });
  }
  check(response.status === 200 && response.body);
  return response.body;
}

async function json(url: string, limit: number, digest?: string) {
  const body = await request(url, 20000);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of body) {
    length += chunk.length;
    check(length <= limit);
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (digest) check(length === limit && 'sha256:' + createHash('sha256').update(bytes).digest('hex') === digest);
  return JSON.parse(bytes.toString('utf8'));
}

// Only final, immutable releases can supply a build. The release date and source SHA have no ordering semantics.
export async function discover(current: ReleaseBuild): Promise<Candidate | undefined> {
  const list: Release[] = await json('https://api.github.com/repos/' + repository + '/releases?per_page=100', 8 * 1024 * 1024);
  const candidates = [];
  for (const item of list) {
    if (item.draft !== false || item.prerelease !== false || item.immutable !== true || !Array.isArray(item.assets)) continue;
    const match = /^v(\d+\.\d+\.\d+)-build\.(\d+)$/.exec(item.tag_name);
    if (!match) continue;
    const next = { ...current, version: match[1]!, build: Number(match[2]) };
    if (!releaseBuild(next) || next.build <= current.build || releaseTag(next) !== item.tag_name) continue;
    const name = releaseName(next);
    const asset = (suffix: string) => item.assets.find(file => file.name === name + suffix && file.state === 'uploaded' &&
      Number.isSafeInteger(file.size) && file.size > 0 && /^sha256:[a-f0-9]{64}$/.test(file.digest));
    const metadata = asset('.json');
    const zip = asset('.zip');
    if (metadata && metadata.size < 4096 && zip && zip.size <= maxZip) {
      candidates.push({ next, metadata, zip });
    }
  }
  const [first, second] = candidates.sort((a, b) => b.next.build - a.next.build);
  if (!first || first.next.build === second?.next.build) return;
  const { next, metadata, zip } = first;
  const base = 'https://github.com/' + repository + '/releases/download/' + releaseTag(next) + '/';
  const data = await json(base + metadata.name, metadata.size, metadata.digest);
  const sha256 = zip.digest.slice(7);
  check(data.sha256 === sha256 && releaseBuild(data) && releaseTag(data) === releaseTag(next));
  if (newerBuild(data, current)) return { release: data, url: base + zip.name, size: zip.size, sha256 };
}

export async function download(item: Candidate, path: string, progress: (value: number) => void) {
  const disk = await statfs(dirname(path));
  check(disk.bavail * disk.bsize > item.size * 8);
  const file = await open(path, 'wx', 0o600);
  try {
    const digest = createHash('sha256');
    let length = 0;
    let last = 0;
    for await (const chunk of await request(item.url, 15 * 60 * 1000)) {
      length += chunk.length;
      check(length <= item.size);
      digest.update(chunk);
      await file.writeFile(chunk);
      const percent = Math.floor(length * 100 / item.size);
      if (percent !== last) progress(last = percent);
    }
    check(length === item.size && digest.digest('hex') === item.sha256);
  } finally {
    await file.close();
  }
}

export async function verifyApp(path: string, release: ReleaseBuild) {
  check(releaseBuild(release));
  const requirement = 'anchor apple generic and identifier "dev.twist.desktop" and certificate leaf[subject.OU] = "' +
    release.team + '" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', path], { timeout: 60000 });
  await run('/usr/bin/codesign', ['--verify', '-R=' + requirement, path], { timeout: 60000 });
  const plist = join(path, 'Contents/Info.plist');
  const field = async (name: string) => (await run('/usr/bin/plutil', ['-extract', name, 'raw', plist])).stdout.trim();
  check(await field('CFBundleVersion') === bundleVersion(release) && await field('CFBundleShortVersionString') === release.version);
}

export async function verifyArchive(item: Candidate, dir: string, zip: string) {
  const target = join(dir, 'verify');
  try {
    await run('/usr/bin/ditto', ['-x', '-k', zip, target], { timeout: 90000 });
    const app = join(target, 'Twist Dev.app');
    await verifyApp(app, item.release);
    await run('/usr/sbin/spctl', ['--assess', '--type', 'execute', app], { timeout: 60000 });
    const { release } = JSON.parse(await readFile(join(app, 'Contents/Resources/runtime/package.json'), 'utf8'));
    check(releaseBuild(release) && releaseTag(release) === releaseTag(item.release) &&
      release.arch === item.release.arch && release.team === item.release.team &&
      release.source === item.release.source && release.commit === item.release.commit);
  } finally {
    await rm(target, { force: true, recursive: true });
  }
}

export async function verifyCached(zip: string, item: Candidate) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(zip)) digest.update(chunk);
  check(digest.digest('hex') === item.sha256);
}
