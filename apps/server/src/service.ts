import { randomBytes } from 'node:crypto';
import { branchGuard } from './branch-guard.ts';
import { consoleRoutes } from './console-routes.ts';
import { switchClients } from './switch-client.ts';
import { workspaceRoutes } from './workspace-routes.ts';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import type { WebSocket } from 'ws';
import { setTimeout as wait } from 'node:timers/promises';
import { clients, clockModes, languages, routes, serviceOrigin, servicePort, themes, webOrigin } from '@twist/core';
import type { StopItem } from '@twist/core';
import type { ClientKind, PreferenceChange, ServerUsage, ServiceSample, WorkspaceSnapshot } from '@twist/types';
import { openPreferences } from './preferences.ts';
import { createProjects } from './projects.ts';
import { notebookRoutes } from './notebook.ts';
import { archiveRoutes } from './review-archives.ts';
import { projectRoutes } from './project-routes.ts';
import { buildId, packaged, root } from './control.ts';
import { identity } from './directories.ts';

const panelSize = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };

export async function createService(database: string, dev: boolean, clientsChanged?: (count: number) => void) {
  const app = Fastify({ forceCloseConnections: true, ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  const origins = new Set([serviceOrigin]);
  if (dev) origins.add(webOrigin);
  const hosts = new Set([...origins].map(origin => new URL(origin).host));
  const connections = new Map<WebSocket, ClientKind>();
  const sentReviews = new WeakMap<WebSocket, number>();
  const incremental = new WeakSet<WebSocket>();
  const viewers = new WeakMap<WebSocket, string>();
  const pendingPongs = new Set<WebSocket>();
  let closeDeadline: NodeJS.Timeout | undefined;
  let preferences: ReturnType<typeof openPreferences> | undefined;
  let projects: ReturnType<typeof createProjects> | undefined;
  function openStorage() {
    preferences ??= openPreferences(database);
    projects ??= createProjects(preferences.projects, broadcast, sessions.terminals, undefined, () => connections.size > 0);
    return preferences;
  }

  let restoring: Promise<void> | undefined;
  let frozen: WorkspaceSnapshot['terminals'] | undefined;
  async function restoreSessions() {
    const storage = openStorage();
    const entries = storage.takeTerminals();
    if (entries.length) await sessions.terminals.restore(entries);
  }
  async function captureSessions() {
    if (!restoring || !preferences?.read().restoreTerminals) return;
    frozen = sessions.terminals.list();
    return sessions.terminals.capture();
  }
  async function saveSessions(entries: Awaited<ReturnType<typeof captureSessions>>) {
    if (!entries) return;
    await sessions.terminals.finishCapture(entries);
    preferences!.saveTerminals(entries);
  }
  let shuttingDown = false;
  let restarting = false;
  let restartReply: ((socket: WebSocket, data: string) => void) | undefined;
  let requests = 0;
  let preferencesRevision = 0;
  // A client can leave while its last save, Git operation or process launch is still pending.
  app.addHook('onRoute', route => {
    if (route.method !== 'POST' && route.method !== 'PATCH') return;
    const handle = route.handler;
    route.handler = async function (request, reply) {
      // A body may finish uploading after the control socket started draining.
      if (restarting || shuttingDown) return reply.code(503).send();
      requests++;
      try { return await handle.call(this, request, reply); }
      finally { requests--; }
    };
  });
  const meters = new Set<WebSocket>();
  const details = new Set<WebSocket>();
  let latest: ServerUsage | undefined;
  let detailFrame: string | undefined;
  function sendUsage(socket: WebSocket, basic?: string) {
    if (!latest || socket.readyState !== socket.OPEN || socket.bufferedAmount) return;
    if (details.has(socket)) {
      detailFrame ??= JSON.stringify({ usage: { ...latest, sessions: sessions.terminals.usage(performance.now()) } });
      socket.send(detailFrame);
    } else if (basic) socket.send(basic);
  }
  let previous: { at: number; seconds: number } | undefined;
  function measure() {
    if (!meters.size) { previous = undefined; return; }
    const at = performance.now();
    const { user, system } = process.cpuUsage();
    const seconds = (user + system) / 1e6;
    const cpu = previous && at > previous.at && at - previous.at < 10000 && seconds >= previous.seconds
      ? (seconds - previous.seconds) * 100000 / (at - previous.at) : undefined;
    previous = { at, seconds };
    latest = { cpu, bytes: process.memoryUsage.rss(), pid: process.pid, at: Date.now() };
    detailFrame = undefined;
    const basic = JSON.stringify({ usage: latest });
    for (const socket of meters) sendUsage(socket, basic);
  }
  const sampling = setInterval(measure, 3000).unref();
  const heartbeat = setInterval(() => {
    for (const socket of connections.keys()) {
      if (socket.readyState !== socket.OPEN) continue;
      if (pendingPongs.has(socket)) {
        socket.terminate();
      } else {
        pendingPongs.add(socket);
        socket.ping();
      }
    }
  }, 15000).unref();
  app.addHook('preClose', async () => {
    if (!shuttingDown && restoring) await saveSessions(await captureSessions());
    shuttingDown = true;
    clearInterval(heartbeat);
    clearInterval(sampling);
    // Give the normal close handshake a chance, even if a peer stopped responding.
    if (app.websocketServer.clients.size) {
      closeDeadline = setTimeout(() => {
        for (const socket of app.websocketServer.clients) socket.terminate();
      }, 1000).unref();
    }
  });
  app.addHook('onClose', async () => {
    // WebSocket close events can arrive after Fastify has stopped listening.
    clearTimeout(closeDeadline);
    for (const socket of app.websocketServer.clients) socket.terminate();
    connections.clear();
    pendingPongs.clear();
    meters.clear();
    details.clear();
    previous = undefined;
    consent = undefined;
    try { await projects?.close(); }
    finally { preferences?.close(); }
  });
  app.addHook('onRequest', async (request, reply) => {
    if (shuttingDown || restarting) return reply.code(503).send();
    const { host, origin } = request.headers;
    if (!host || !hosts.has(host) || (origin && !origins.has(origin))) {
      return reply.code(403).send();
    }
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: http: https:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:" + servicePort + "; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
  });

  let noteRevision = 0;
  function broadcast(samples?: ServiceSample[]) {
    if (shuttingDown) return;
    if (samples) {
      const message = JSON.stringify({ samples });
      let needsSnapshot = false;
      for (const socket of connections.keys()) {
        if (socket.readyState !== socket.OPEN) continue;
        if (incremental.has(socket)) socket.send(message);
        else needsSnapshot = true;
      }
      if (!needsSnapshot) return;
    }
    const consoleState = sessions.snapshot();
    if (!connections.size) return;
    const audience = { web: new Set<WebSocket | string>(), desktop: new Set<WebSocket | string>() };
    for (const [socket, client] of connections) audience[client].add(viewers.get(socket) ?? socket);
    const snapshot: WorkspaceSnapshot = {
      ...consoleState,
      terminals: frozen ?? consoleState.terminals,
      branchCheck: branches.current(),
      preferences: openStorage().read(),
      preferencesRevision,
      review: openStorage().review(),
      noteRevision,
      archiveRevision: openStorage().archives.revision(),
      previews: projects!.previews.read(),
      groups: openStorage().projects.groups(),
      focusOrder: openStorage().projects.focusOrder(),
      projects: projects!.snapshot(),
      clients: { web: audience.web.size, desktop: audience.desktop.size },
      runtime: { platform: process.platform, arch: process.arch, node: process.version, port: servicePort },
    };
    // Port and memory samples change often. Send the checklist once per revision and connection.
    let full: string | undefined;
    let update: string | undefined;
    for (const socket of connections.keys()) {
      if (socket.readyState !== socket.OPEN || (samples && incremental.has(socket))) continue;
      if (sentReviews.get(socket) !== snapshot.review.revision) {
        socket.send(full ??= JSON.stringify(snapshot));
        sentReviews.set(socket, snapshot.review.revision);
      } else {
        socket.send(update ??= JSON.stringify({ ...snapshot, review: undefined }));
      }
    }
  }

  await app.register(websocket, { options: { maxPayload: 65536, perMessageDeflate: false } });
  const registry = () => {
    openStorage();
    return projects!;
  };
  const sessions = consoleRoutes(app, openStorage, registry, broadcast, () => restarting || shuttingDown,
    viewer => connections.size === 1 && viewers.get(connections.keys().next().value!) === viewer);
  const switching = switchClients(app, dev, connections);
  const branches = branchGuard(connections, broadcast, () => switching.busy() || shuttingDown);
  projectRoutes(app, registry, openStorage, broadcast);
  // A local build lives below its checkout. Installed copies have no implicit project binding.
  const checkout = packaged
    ? /^(.*)\/dist\/\d+\.\d+\.\d+\/builds\/[a-f0-9]{40}\/mac(?:-arm64)?\/Twist Dev\.app\/Contents\/Resources\/runtime$/.exec(root)?.[1]
    : root;
  notebookRoutes(app, openStorage, () => { noteRevision++; broadcast(); });
  archiveRoutes(app, openStorage, broadcast, checkout ? await identity(checkout).catch(() => undefined) : undefined);
  const workspace = workspaceRoutes(app, registry, id => {
    registry().refreshCounts([id]);
    const event = JSON.stringify({ invalidate: id });
    for (const socket of connections.keys()) if (socket.readyState === socket.OPEN) socket.send(event);
  }, branches);
  app.get(routes.health, async () => ({
    service: 'twist-dev', build: buildId,
    blocker: connections.size ? 'clients' : sessions.busy() ? 'sessions' :
      switching.busy() ? 'handoff' : busy() ? 'work' : undefined,
  }));
  app.get<{ Querystring: { client: ClientKind; viewer?: string; samples?: string; usage?: string; tree?: string } }>(routes.events, {
    websocket: true,
    preValidation: async (request, reply) => {
      if (!request.headers.origin || !clients.includes(request.query.client)) {
        return reply.code(403).send();
      }
      if (request.ws && !restarting && !shuttingDown) await (restoring ??= restoreSessions());
    },
  }, (socket, request) => {
    if (restarting || shuttingDown || branches.current()) return socket.close(1013);
    connections.set(socket, request.query.client);
    if (request.query.viewer) viewers.set(socket, request.query.viewer);
    socket.on('message', data => {
      if (data.toString() === 'projects:refresh') {
        projects?.refresh();
        return;
      }
      if (meters.has(socket) && request.query.tree === 'panel') {
        if (data.toString() === 'usage:open') {
          details.add(socket);
          return sendUsage(socket);
        }
        if (data.toString() === 'usage:close') {
          details.delete(socket);
          if (!details.size) detailFrame = undefined;
          return;
        }
      }
      restartReply?.(socket, data.toString());
      branches.receive(socket, data.toString());
    });
    clientsChanged?.(connections.size);
    if (request.query.samples === '1') incremental.add(socket);
    if (connections.size === 1) {
      projects?.refresh();
      projects?.refreshCounts(projects.snapshot().map(p => p.id));
    }
    socket.on('pong', () => pendingPongs.delete(socket));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      meters.delete(socket);
      details.delete(socket);
      if (!details.size) detailFrame = undefined;
      pendingPongs.delete(socket);
      if (connections.delete(socket)) {
        clientsChanged?.(connections.size);
        broadcast();
      }
    });
    broadcast();
    switching.notify(socket);
    if (request.query.usage === '1') {
      meters.add(socket);
      if (request.query.tree !== 'panel') details.add(socket);
      if (meters.size === 1) { previous = undefined; measure(); }
    }
  });

  app.patch<{ Body: PreferenceChange }>(routes.preferences, {
    schema: {
      body: {
        type: 'object',
        minProperties: 1,
        maxProperties: 1,
        additionalProperties: false,
        properties: {
          language: { enum: languages },
          clock: { enum: clockModes },
          resetConfirmations: { const: true },
          checkoutNewBranch: { type: 'boolean' },
          changePathTree: { type: 'boolean' },
          autoSave: { type: 'boolean' },
          restoreTerminals: { type: 'boolean' },
          theme: { enum: themes },
          layout: {
            type: 'object',
            minProperties: 1,
            additionalProperties: false,
            properties: {
              left: panelSize, right: panelSize, bottom: panelSize,
              leftTab: { enum: ['files', 'search', 'git'] },
              rightTab: { enum: ['details', 'review', 'files', 'records'] },
              allNotes: { type: 'boolean' },
              rightOrder: { type: 'array', uniqueItems: true, minItems: 3, maxItems: 4,
                items: { enum: ['details', 'review', 'files', 'records'] } },
              leftOpen: { type: 'boolean' }, rightOpen: { type: 'boolean' }, bottomOpen: { type: 'boolean' },
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    if (!request.headers.origin || request.headers['x-twist-dev'] !== '1') {
      return reply.code(403).send();
    }
    openStorage().update(request.body);
    reply.header('X-Twist-Revision', ++preferencesRevision);
    broadcast();
    return reply.code(204).send();
  });
  function busy() {
    return shuttingDown || restarting || connections.size > 0 || requests > 0 || switching.busy() ||
      sessions.busy() || !!projects?.busy();
  }
  let consent: { ids: string; until: number; client: WebSocket | string } | undefined;
  let checking = false;
  // Live file and Git reads also use POST. Stop admitting requests before waiting
  // so overlapping polls cannot keep a restart busy indefinitely.
  async function drainRequests(pending?: () => boolean) {
    for (let i = 0; i < 120 && (requests || pending?.()); i++) await wait(50);
  }

  async function prepareRestart(owned: () => boolean) {
    if (checking || restarting || shuttingDown || !owned()) return 'busy' as const;
    if (switching.busy()) return 'handoff' as const;
    const browsers = [...connections].filter(([, kind]) => kind === 'web').map(([socket]) => socket);
    const pending = new Set(browsers);
    const token = randomBytes(24).toString('hex');
    let drafts = false;
    restarting = true;
    consent = undefined;
    try {
      // Browsers reconnect in place. Check their drafts before disconnecting their streams.
      restartReply = (socket, reply) => {
        if (!pending.has(socket)) return;
        if (reply === token + ':blocked') drafts = true;
        if (reply === token + ':ready' || drafts) pending.delete(socket);
      };
      for (const socket of browsers) {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ restartCheck: token }));
      }
      workspace.abortReads();
      await drainRequests(() => !drafts && pending.size > 0);
      if (drafts) return 'drafts' as const;
      if (pending.size) return 'clients' as const;
      if (!owned() || requests || projects?.writing() || branches.current()) return 'work' as const;
      if (switching.busy()) return 'handoff' as const;
      const saved = await captureSessions();
      await registry().drain(owned);
      if (sessions.busy() || projects?.busy()) return 'busy' as const;
      await saveSessions(saved);
      shuttingDown = true;
      return 'ready' as const;
    } finally {
      restartReply = undefined;
      restarting = false;
      if (frozen && !shuttingDown) {
        frozen = undefined;
        broadcast();
      }
      if (!shuttingDown) for (const socket of browsers) {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ restartCheck: null }));
      }
    }
  }

  async function prepareClose(orphan: boolean, confirmed = false) {
    if (checking || restarting || shuttingDown) return 'busy' as const;
    const client = connections.keys().next().value;
    const owner = client && viewers.get(client);
    const identity = owner ?? client;
    function blocker() {
      if (shuttingDown) return 'busy' as const;
      if (switching.busy()) return 'handoff' as const;
      // Only an owner-verified close may retire an empty backend after the page disconnected.
      // A missing viewer can never confirm ending a shell or a pending operation.
      if (!orphan && !client && (connections.size || sessions.busy() || projects?.busy() || requests)) {
        return 'shared' as const;
      }
      if ((!orphan && client && ![...connections.keys()].some(socket => (viewers.get(socket) ?? socket) === identity)) || sessions.shared(owner) ||
        [...connections].some(([socket, kind]) => orphan || kind !== 'desktop' || (viewers.get(socket) ?? socket) !== identity)) {
        return 'shared' as const;
      }
    }
    checking = true;
    const prior = consent;
    consent = undefined;
    try {
      const initial = blocker();
      if (initial) return initial;
      restarting = true;
      // Let accepted saves, Git commands, search workers and installs finish before any signals.
      await drainRequests();
      let inspection = await sessions.terminals.inspect();
      const reason = blocker();
      if (reason) return reason;
      const names = new Map(projects?.snapshot().map(p => [p.id, p]));
      const items: StopItem[] = inspection.items.map(item => {
        const p = item.project && names.get(item.project);
        return { ...item, project: p ? p.name : item.project ? '#' + item.project : undefined,
          status: 'service' in item && item.service && (p && (p.state === 'starting' || p.state === 'stopping')) ? p.state : item.status };
      });
      for (const task of projects?.pendingWork() ?? []) {
        items.push({ project: names.get(task.id)?.name ?? '#' + task.id, status: task.state });
      }
      if (requests && !items.some(item => item.status === 'pendingWrite') ||
        projects?.busy() && !items.some(item => item.service || !item.id)) items.push({ status: 'pendingWrite' });
      // Only the owning desktop may retire managed previews and services on explicit exit.
      const drain = !orphan && !!projects?.busy() && !projects.writing();
      const idle = inspection.idle(drain) && !requests && (drain || !projects?.busy());
      let saved: Awaited<ReturnType<typeof captureSessions>>;
      if (items.length) {
        if (!orphan && (!confirmed || !idle)) {
          if (idle && identity) consent = { ids: inspection.ids, client: identity, until: Date.now() + 60000 };
          return `details:${JSON.stringify({ idle, items })}` as const;
        }
        if (!idle) return 'sessions' as const;
        if (!orphan && (!identity || prior?.client !== identity ||
          prior.ids !== inspection.ids || prior.until < Date.now())) return 'busy' as const;
        saved = await captureSessions();
        if (drain) {
          try { await projects!.drain(); }
          catch { return 'busy' as const; }
          inspection = await sessions.terminals.inspect();
          if (blocker() || projects?.busy() || requests || !inspection.idle()) return 'busy' as const;
        }
        // Recheck the same sessions immediately before requesting a graceful exit.
        if (!await inspection.close()) {
          const live = new Set(sessions.terminals.list().filter(s => !s.exit).map(s => s.id));
          const remaining = items.filter(item => item.id && live.has(item.id)).map(item => ({ ...item, status: 'exitPending' }));
          if (!remaining.length || orphan) return 'busy' as const;
          return `details:${JSON.stringify({ idle: false, items: remaining })}` as const;
        }
      } else saved = await captureSessions();
      if (sessions.busy() || projects?.busy() || requests || blocker()) return 'busy' as const;
      await saveSessions(saved);
      shuttingDown = true;
      return 'ready' as const;
    } finally {
      restarting = false;
      if (frozen && !shuttingDown) {
        frozen = undefined;
        broadcast();
      }
      checking = false;
    }
  }
  async function selectDropped(paths: unknown) {
    if (shuttingDown || restarting || switching.busy() || ![...connections.values()].includes('desktop')) {
      throw new Error('busy');
    }
    requests++;
    try { return await registry().selectDropped(paths); }
    finally { requests--; }
  }
  return { app, openStorage, busy, stopping: () => checking || restarting || shuttingDown, prepareRestart, prepareClose, selectDropped };
}
