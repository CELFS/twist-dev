import { constants } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { clients, routes, serviceOrigin, webOrigin } from '@twist/core';
import type { ClientKind, WorkspaceView } from '@twist/types';
import { packaged, root } from './control.ts';
import { openTarget, windows } from './platform.ts';
import { run } from './directories.ts';
import { safePath } from './git/changes.mjs';

const text = { type: 'string' };
const number = { type: 'number', minimum: 0 };
const id = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const ids = { type: 'array', items: id };
const flag = { type: 'boolean' };
const digest = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const fields = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const file = fields({ base: fields({ text, version: text }), text });
const editor = fields({ lineNumber: id, column: id, top: number, left: number,
  selections: { type: 'array', maxItems: 100, items: fields({
    selectionStartLineNumber: id, selectionStartColumn: id, positionLineNumber: id, positionColumn: id,
  }) },
}, ['lineNumber', 'column', 'top', 'left']);
const oid = { type: 'string', pattern: '^[0-9a-f]{40}([0-9a-f]{24})?$' };
const boundary = { page: { type: 'integer', minimum: 0, maximum: 999999 },
  lanes: { type: 'array', maxItems: 128, items: oid }, colors: { type: 'array', maxItems: 128,
    items: { type: 'integer', minimum: 0, maximum: 9 } } };
const endpoint = fields({ slot: { type: 'string', pattern: '^(?:[hb]|0|[1-9][0-9]{0,5})$' },
  name: text, target: digest, local: flag, commit: flag }, ['slot', 'name', 'target', 'local']);
const terminalId = { type: 'string', pattern: '^[0-9a-f]{48}$' };
const pair = { type: 'array', minItems: 2, maxItems: 2, uniqueItems: true, items: terminalId };
const panels = {
  right: { enum: ['details', 'review', 'files', 'records'] },
  bottom: { enum: ['terminal', 'tasks'] }, terminal: { type: 'string', pattern: '^(|[0-9a-f]{48})$' },
  terminalLayout: fields({ listed: flag, listWidth: number, stacked: flag,
    order: { type: 'array', uniqueItems: true, items: terminalId },
    groups: { type: 'array', items: fields({ ids: pair, stacked: flag }, ['ids']) },
    ratio: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 1 } }, ['listed', 'ratio']),
  terminalSplit: pair,
  expandedFolders: { type: 'array', items: text, uniqueItems: true },
};
const location = {
  selected: id,
  source: { oneOf: [
    fields({ kind: { const: 'graph' } }),
    fields({ kind: { const: 'file' }, path: text }),
    fields({ kind: { const: 'diff' }, path: text, draft: text, side: { enum: ['changes', 'staged', 'conflict'] } }),
    fields({ kind: { const: 'history' }, project: id, history: digest, target: digest, file: digest,
      logPage: { type: 'string', pattern: '^(|(?:r[0-9a-f]{64})?(?:0|[1-9][0-9]{0,5})|(?:g(?:0|[1-9][0-9]{0,5})|c(?:(?:[hb]|0|[1-9][0-9]{0,5}):){2}[0-9a-f]{64})(?:@[td][al](?:[0-9a-f]{64})?)?|f[0-9a-f]{40}(?:[0-9a-f]{24})?)$' }, path: text, label: text }),
  ] },
  diff: fields({ mode: { enum: ['hunks', 'full'] }, row: number, within: number, left: number, bottom: flag }, []),
};
const view = fields({
  workspace: { type: 'string', maxLength: 100 },
  workspaceProfile: fields({ ids: { ...ids, uniqueItems: true, maxItems: 500 }, profile: { type: 'string', maxLength: 1048576 } }),
  tabs: { type: 'array', items: fields({
    order: fields({ strip: id, opened: id, pinned: id }, []),
    project: id, path: text, preview: flag, pinned: flag, closed: flag, editing: flag, file, editor,
  }, ['project', 'path', 'preview', 'pinned', 'closed', 'editing']) },
  ...location, ...panels, tab: { enum: ['files', 'search', 'git'] },
  trail: fields({
    back: { type: 'array', maxItems: 100, items: fields(location, []) },
    forward: { type: 'array', maxItems: 100, items: fields(location, []) },
    comparisons: { type: 'array', items: fields(location, ['selected', 'source']) },
  }),
  terminalPositions: { type: 'array', items: fields({
    session: terminalId, top: number, query: text, index: { type: 'integer', minimum: 0 },
  }, ['session']) },
  projectViews: { type: 'array', items: fields({
    ...panels, project: { type: 'integer', minimum: 0 }, treeTop: number, listTop: number,
    last: location.source, treePath: text,
    filter: text, expanded: ids, graphOpen: flag, graphTop: number,
    search: fields({
      mode: { enum: ['names', 'contents'] }, scope: { enum: ['current', 'all'] }, input: text, filter: text,
      expanded: flag, selected: { type: 'integer', minimum: 0 }, top: number,
      settings: fields({ directory: text, include: text, exclude: text, opened: flag, caseSensitive: flag,
        wholeWord: flag, regex: flag, replacement: text },
        ['directory', 'include', 'exclude', 'opened', 'caseSensitive', 'wholeWord', 'regex']),
    }),
    graphLayout: fields({ tree: flag, treeWidth: number, compact: flag, search: text,
      closed: { type: 'array', items: text, uniqueItems: true },
      sizes: fields({ graphColumn: number, graphDescription: number, graphHash: number, graphAuthor: number, graphDate: number }, []),
    }, ['tree', 'compact', 'sizes']),
    graphFiles: fields({ target: digest, tree: flag, height: number, closed: { type: 'array', items: text, uniqueItems: true } },
      ['target', 'tree', 'closed']),
    graph: fields({ ...boundary, scope: { type: 'string', pattern: '^[td][al](?:[0-9a-f]{64})?$' }, viewport: fields(boundary, ['page', 'lanes']), revision: digest, oid, base: digest,
      pair: fields({ from: endpoint, to: endpoint }, ['to']),
      track: oid, sync: digest, side: { enum: ['ahead', 'behind'] }, commit: digest,
      rangePage: { type: 'integer', minimum: 0, maximum: 999999 } }, ['page', 'lanes']),
  }, ['project', 'expandedFolders', 'treeTop', 'listTop', 'right', 'bottom', 'filter', 'expanded', 'terminalLayout', 'terminal']) },
  filter: text, expanded: ids, wrapped: flag, editing: flag,
  file, editor,
  commit: fields({ draft: text, message: text }),
  review: fields({ revision: number, language: text, page: text, custom: text, ids,
    positions: { type: 'array', items: fields({ group: text, item: text }) },
    done: { type: 'array', items: text }, scope: text, release: text },
    ['revision', 'language', 'page', 'custom', 'ids', 'done']),
}, ['tab', 'right', 'bottom', 'terminal', 'expandedFolders', 'filter', 'expanded', 'wrapped', 'review']);

async function launch(target: ClientKind, ticket: string, dev: boolean) {
  // Only the local workspace and this installation can be opened. No caller-supplied URLs or paths.
  if (windows) {
    if (target === 'web') await openTarget((dev ? webOrigin : serviceOrigin) + '/#switch=' + ticket, { timeout: 8000 });
    else if (packaged) await openTarget(resolve(root, '../../Twist Dev.exe'), { timeout: 8000 });
    else await run(join(root, 'apps/desktop/node_modules/electron/dist/electron.exe'),
      [join(root, 'apps/desktop/dist/main.cjs'), ...(dev ? ['--dev'] : [])], { timeout: 8000 });
    return;
  }
  const args = target === 'web' ? [(dev ? webOrigin : serviceOrigin) + '/#switch=' + ticket]
    : packaged ? [resolve(root, '../../..')]
    : ['-n', '-a', join(root, 'apps/desktop/node_modules/electron/dist/Electron.app'),
      '--args', join(root, 'apps/desktop/dist/main.cjs'), ...(dev ? ['--dev'] : [])];
  await run('/usr/bin/open', args, { timeout: 8000 });
}

type Switch = { target: ClientKind } & ({ view: WorkspaceView } | { ticket: string });

export function switchClients(app: FastifyInstance, dev: boolean, connections: Map<WebSocket, ClientKind>) {
  // Keep a single short-lived handoff per destination. Never put file contents in URLs or storage.
  const pending = new Map<ClientKind, { ticket: string; view: WorkspaceView; timer: NodeJS.Timeout }>();
  function clear(target: ClientKind) {
    clearTimeout(pending.get(target)?.timer);
    pending.delete(target);
  }
  function notify(socket: WebSocket) {
    const entry = pending.get('desktop');
    if (entry && connections.get(socket) === 'desktop' && socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ switchTicket: entry.ticket }));
    }
  }
  app.post<{ Body: Switch }>(routes.switchClient, {
    bodyLimit: constants.MAX_STRING_LENGTH,
    onRequest: async (request, reply) => {
      if (!request.headers.origin || request.headers['x-twist-dev'] !== '1') return reply.code(403).send();
      reply.header('Cache-Control', 'no-store');
    },
    schema: { body: { oneOf: [
      fields({ target: { enum: clients }, view }),
      fields({ target: { enum: clients }, ticket: { type: 'string', pattern: '^[0-9a-f]{48}$' } }),
    ] } },
  }, async (request, reply) => {
    const data = request.body;
    const target = data.target;
    if ('ticket' in data) {
      const entry = pending.get(target);
      if (!entry || entry.ticket !== data.ticket) return reply.code(410).send();
      clear(target);
      return entry.view;
    }
    const seen = new Set<string>();
    const previews = new Set<number>();
    for (const tab of data.view.tabs ?? []) {
      const key = tab.project + ':' + tab.path;
      if (!safePath(tab.path) || (tab.path === '.env.local' && (tab.file || tab.editing || tab.editor)) ||
        seen.has(key) || (tab.closed && (!tab.pinned || tab.file || tab.editing)) ||
        (tab.preview && (tab.pinned || tab.file || tab.editing || previews.has(tab.project)))) return reply.code(400).send();
      seen.add(key);
      if (tab.preview) previews.add(tab.project);
    }
    const { source, selected, tabs, trail, projectViews, workspaceProfile } = data.view;
    const allowed = (id?: number) => !id || !workspaceProfile || workspaceProfile.ids.includes(id);
    function validLocation(id?: number, entry?: WorkspaceView['source']) {
      return allowed(id) && (!entry || (!!id && (entry.kind !== 'history' || entry.project === id) &&
        (!('path' in entry) || (safePath(entry.path) && entry.path !== '.env.local'))));
    }
    if (!validLocation(selected, source)) return reply.code(400).send();
    const projects = new Set<number>();
    for (const item of projectViews ?? []) {
      if (projects.has(item.project) || !validLocation(item.project, item.last) ||
        (item.treePath !== undefined && (!safePath(item.treePath) || item.treePath === '.env.local')) ||
        item.expandedFolders.some(path => !safePath(path)) ||
        item.graphFiles?.closed.some(path => !safePath(path)) || (item.terminalSplit && !item.terminalSplit.includes(item.terminal))) return reply.code(400).send();
      projects.add(item.project);
    }
    if (trail) {
      for (const { selected, source } of [...trail.back, ...trail.forward, ...trail.comparisons]) {
        if (!validLocation(selected, source)) return reply.code(400).send();
      }
    }
    if (data.view.terminalSplit && !data.view.terminalSplit.includes(data.view.terminal)) return reply.code(400).send();
    if (source?.kind === 'file' && tabs && !tabs.some(tab =>
      tab.project === selected && tab.path === source.path && !tab.closed)) return reply.code(400).send();
    if (data.view.file && data.view.source?.kind !== 'file') return reply.code(400).send();
    if (data.view.expandedFolders.some(path => !safePath(path))) return reply.code(400).send();
    const ticket = randomBytes(24).toString('hex');
    clear(target);
    pending.set(target, { ticket, view: data.view, timer: setTimeout(() => clear(target), 30000).unref() });
    try {
      await launch(target, ticket, dev);
      if (target === 'desktop') for (const socket of connections.keys()) notify(socket);
      return reply.code(204).send();
    } catch {
      if (pending.get(target)?.ticket === ticket) clear(target);
      return reply.code(409).send();
    }
  });
  app.addHook('onClose', async () => { for (const target of pending.keys()) clear(target); });
  return { notify, busy: () => pending.size > 0 };
}
