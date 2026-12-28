import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { BlockList } from 'node:net';
import type { Manager, ReviewProof } from '@twist/types';
import { identity, manifest, repository, run } from './directories.ts';
import { safePath, sensitive } from './git/changes.mjs';
import { sourceText } from './review-sources.ts';

interface Asset {
  file: string;
  url: string;
  sha256?: string;
}
export interface ReviewChecks {
  assets?: Asset[];
  uploads?: string;
  typecheck?: string;
  build?: string;
}
type Approval = { identity: string; tree: string; signature: string; manager: Manager; scripts: boolean; network: boolean };

function proof(category: ReviewProof['category'], result: ReviewProof['result'], location = '', evidence = ''): ReviewProof {
  return { category, result, location, evidence, at: Date.now() };
}

async function command(root: string, category: 'typecheck' | 'build', name: string | undefined, approval: Approval) {
  if (!name || !approval.scripts) return proof(category, 'skipped', name);
  const { manager, signature } = approval;
  if (!['npm', 'pnpm', 'yarn'].includes(manager)) return proof(category, 'unknown');
  const info = await manifest(root);
  if (await identity(root) !== approval.identity || info.signature !== signature || !info.names.includes(name) ||
    approval.tree && (await repository(root)).key !== approval.tree) {
    return proof(category, 'unknown', name);
  }
  const label = manager + ' run ' + name;
  const options = { cwd: root, timeout: 300000, maxBuffer: 4 * 1024 * 1024, env: {
    ...process.env, COREPACK_ENABLE_NETWORK: '0', npm_config_offline: 'true', YARN_ENABLE_NETWORK: '0',
  } };
  try {
    await run(manager, ['run', name], options);
    return proof(category, 'passed', label, 'exit 0 · ' + signature);
  } catch (error) {
    const { code, stdout, stderr } = error as { code?: unknown; stdout?: string; stderr?: string };
    if (typeof code !== 'number' || code <= 0) return proof(category, 'unknown', label);
    // Keep the diagnostic location, never the process output or environment.
    const path = (stdout + '\n' + stderr).split('\n').map(line =>
      /^\s*(?:\.\/)?([\w.-][\w./-]*\.\w+(?:\(\d+,\d+\)|:\d+(?::\d+)?))/.exec(line)?.[1])
      .find(value => value && safePath(value) && !sensitive(value));
    return proof(category, 'failed', path ?? label, label + ' · exit ' + code + ' · ' + signature);
  }
}

const excluded = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) excluded.addSubnet(address, bits);

// Pin the checked public address. Never follow redirects, use cookies or load a URL from document text.
async function download(url: URL, compare: boolean) {
  const { address } = await lookup(url.hostname, { family: 4 });
  if (excluded.check(address)) throw new Error('invalidReview');
  return new Promise<{ status: number; sha256?: string }>((resolve, reject) => {
    const req = get(url, {
      agent: false, family: 4, lookup: (_host, _options, done) => done(null, address, 4),
      signal: AbortSignal.timeout(15000),
    }, async response => {
      try {
        const status = response.statusCode ?? 0;
        if (!compare || status !== 200) return resolve({ status });
        let size = 0;
        const hash = createHash('sha256');
        for await (const chunk of response) {
          size += chunk.length;
          if (size > 64 * 1024 * 1024) throw new Error('limit');
          hash.update(chunk);
        }
        resolve({ status, sha256: hash.digest('hex') });
      } catch (error) { reject(error); }
      finally { response.destroy(); }
    });
    req.once('error', reject);
  });
}

function references(text: string, link: string) {
  return text.split(/["'\s`<>()\[\]]+/).includes(link);
}

export async function checkRelease(root: string, config: ReviewChecks, approval: Approval, request = download) {
  const proofs: ReviewProof[] = [];
  let uploads: unknown;
  if (config.uploads) {
    try { uploads = JSON.parse(await sourceText(root, config.uploads)); } catch {}
  }
  for (const { file, url, sha256 } of config.assets ?? []) {
    const link = new URL(url);
    if (link.protocol !== 'https:' || link.username || link.password || link.port || link.search || link.hash ||
      link.href !== url || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(link.hostname) || url.length > 2048 ||
      sha256 !== undefined && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('invalidReview');
    proofs.push(proof('upload', !Array.isArray(uploads) ? 'unknown' : uploads.includes(url) ? 'passed' : 'failed',
      config.uploads ?? '', url));
    let present: boolean | undefined;
    try { present = references(await sourceText(root, file), url); } catch {}
    let remote: Awaited<ReturnType<typeof download>> | undefined;
    if (present && approval.network) remote = await request(link, !!sha256).catch(() => undefined);
    const status = remote?.status;
    proofs.push(proof('reference', present === false ? 'failed' : !present ? 'unknown' : !approval.network ? 'skipped'
      : status === 200 ? 'passed' : status && status >= 400 ? 'failed' : 'unknown',
      file, url + (status ? ' · HTTP ' + status : '')));
    if (sha256) proofs.push(proof('hash', !approval.network ? 'skipped' :
      !remote?.sha256 ? 'unknown' : remote.sha256 === sha256 ? 'passed' : 'failed',
      url, [sha256, remote?.sha256].filter(Boolean).join(' / ')));
  }
  for (const category of ['upload', 'reference', 'hash'] as const) {
    if (!proofs.some(p => p.category === category)) proofs.push(proof(category, 'skipped'));
  }
  for (const category of ['typecheck', 'build'] as const) {
    proofs.push(await command(root, category, config[category], approval));
  }
  return proofs;
}
