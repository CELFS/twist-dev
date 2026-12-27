// List local review scopes with: pnpm review:import --list
// Import a Bot checklist with: pnpm review:import < checklist.json
// Input: {scope, version, items: [{id, title, note, page, steps, expected}]}. Reuse stable IDs on each revision.
import { readFileSync } from 'node:fs';
import { routes, serviceOrigin } from '@twist/core';

const body = process.argv[2] === '--list' ? { action: 'list' } :
  { ...JSON.parse(readFileSync(0, 'utf8')), action: 'import' };
const response = await fetch(serviceOrigin + routes.archives, {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
  headers: { Origin: serviceOrigin, 'Content-Type': 'application/json', 'X-Twist-Dev': '1', 'X-Twist-Import': '1' },
  body: JSON.stringify(body),
});
if (!response.ok) throw new Error('HTTP ' + response.status);
console.log(JSON.stringify(await response.json(), null, 2));
