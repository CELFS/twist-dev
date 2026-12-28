// List local review scopes with: pnpm review:import --list
// Import a Bot checklist with: pnpm review:import < checklist.json
// Input: {scope, version, items: [{id, title, note, page, steps, expected}]}. Reuse stable IDs on each revision.
// Link a fix locally with: pnpm review:import --fix < fix.json
// Input: {scope, version, id, revision, taskId, commit}. Use the reviewed revision and a full commit ID.
// Generate from a trusted local file: pnpm review:import --generate <config.json> [--run] [--fetch]
// See README for the Markdown format and separate script and asset permissions.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { routes, serviceOrigin } from '@twist/core';
import { identity, plainFile, repository } from '../src/directories.ts';
import { collectPages, reviewHead } from '../src/review-sources.ts';
import { checkRelease } from '../src/review-checks.ts';

async function post(body) {
  const response = await fetch(serviceOrigin + routes.archives, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Origin: serviceOrigin, 'Content-Type': 'application/json', 'X-Twist-Dev': '1', 'X-Twist-Import': '1' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

async function generate(filename, flags) {
  if (!filename || filename.startsWith('--') || flags.some(flag => !['--run', '--fetch'].includes(flag))) {
    throw new Error('invalidReview');
  }
  const config = JSON.parse(await plainFile(resolve(filename), 512 * 1024));
  const { scope, version, project, site = '', language = '' } = config;
  const root = resolve(dirname(filename), config.root);
  const target = { project, site, language };
  const treeKey = () => repository(root).then(repo => repo.key, () => '');
  const key = { scope, version, identity: await identity(root), tree: await treeKey() };
  const { revision, manager, signature } = await post({ action: 'prepare', ...key, target });
  const { items, commit, gaps } = await collectPages(root, config);
  const proofs = await checkRelease(root, config, { manager, signature, identity: key.identity, tree: key.tree,
    scripts: flags.includes('--run'), network: flags.includes('--fetch') });
  if (await identity(root) !== key.identity || await treeKey() !== key.tree ||
    commit && await reviewHead(root) !== commit) throw new Error('reviewChanged');
  const result = await post({ action: 'generate', ...key, revision, items, run: { ...target, commit, gaps, proofs } });
  return { ...result, gaps, proofs };
}

const [, , action, filename, ...flags] = process.argv;
if (action !== undefined && action !== '--generate' && (!['--list', '--fix'].includes(action) || filename !== undefined)) {
  throw new Error('invalidReview');
}
const result = action === '--generate' ? await generate(filename, flags) :
  await post(action === '--list' ? { action: 'list' } : { ...JSON.parse(readFileSync(0, 'utf8')), action: action === '--fix' ? 'fix' : 'import' });
console.log(JSON.stringify(result, null, 2));
