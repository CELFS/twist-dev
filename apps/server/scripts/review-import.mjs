// List local review scopes with: pnpm review:import --list
// Import a Bot checklist with: pnpm review:import < checklist.json
// Input: {scope, version, items: [{id, title, note, page, steps, expected}]}. Reuse stable IDs on each revision.
// Prefer at most one level by default. Put checks directly under peer groups such as groupPath: ["Filters"] or omit the field.
// For nested sections, ask the AI for multiple levels or add groupPath: ["Catalog", "Filters"] to a check or generation page rule.
// Link a fix locally with: pnpm review:import --fix < fix.json
// Input: {scope, version, id, revision, taskId, commit}. Use the reviewed revision and a full commit ID.
// Read a scoped checklist or its backups: pnpm review:import --query < scope.json (or --backups)
// Preview and apply the same JSON: pnpm review:import --preview < change.json, then --apply < change.json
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
  if (!response.ok) {
    const detail = await response.json().catch(() => undefined);
    throw new Error('HTTP ' + response.status + ' ' + (detail?.message ?? detail?.error ?? 'invalidReview'));
  }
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

async function main() {
  const [, , action, filename, ...flags] = process.argv;
  if (action === '--generate') return generate(filename, flags);
  if (filename !== undefined) throw new Error('invalidReviewArguments');
  if (action === '--list') return post({ action: 'list' });
  if (action !== undefined && !['--fix', '--query', '--backups', '--preview', '--apply'].includes(action)) {
    throw new Error('invalidReviewArguments');
  }
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); }
  catch { throw new Error('invalidReviewJSON'); }
  return post({ ...input, action: action?.slice(2) ?? 'import' });
}

try {
  console.log(JSON.stringify(await main(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
