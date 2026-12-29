import { join } from 'node:path';
import { realpath } from 'node:fs/promises';
import { safePath, sensitive } from './git/changes.mjs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { routes } from '@twist/core';
import type { ConsoleAction, ConsoleFrame, StreamTarget } from '@twist/types';
import { choose, digest, identity, ProjectError } from './directories.ts';
import type { openPreferences } from './preferences.ts';
import type { createProjects } from './projects.ts';
import { createTerminals } from './terminals.ts';

const project = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const session = { type: 'string', pattern: '^[0-9a-f]{48}$' };
function command(action: string[], fields: Record<string, unknown>, optional: Record<string, unknown> = {}) {
  return {
    type: 'object', additionalProperties: false, required: ['action', ...Object.keys(fields)],
    properties: { action: { enum: action }, ...fields, ...optional },
  };
}

function sameOrigin(request: FastifyRequest) {
  const { host, origin } = request.headers;
  const names = request.raw.rawHeaders.filter((_, i) => i % 2 === 0).map(name => name.toLowerCase());
  return origin === 'http://' + host && names.filter(n => n === 'origin').length === 1 &&
    names.filter(n => n === 'host').length === 1;
}

export function consoleRoutes(app: FastifyInstance, storage: () => ReturnType<typeof openPreferences>,
  projects: () => ReturnType<typeof createProjects>, changed: () => void, draining: () => boolean,
  soleClient: (viewer: string) => boolean) {
  const terminals = createTerminals(changed);
  const grants = new Map<string, { target: StreamTarget; origin: string; expires: number }>();
  const streams = new Map<WebSocket, StreamTarget | undefined>();
  const viewers = new WeakMap<WebSocket, string>();
  const pending = new Set<WebSocket>();
  const releases = new Map<WebSocket, () => void>();
  let choosing = false;
  let closed = false;

  function directory() {
    const folder = storage().terminalDirectory() ?? { path: homedir(), identity: '' };
    return { ...folder, version: digest(folder) };
  }
  function snapshot() {
    const { path, version } = directory();
    const list = terminals.list();
    for (const [key, { target }] of grants) {
      if (target.kind === 'terminal' && !list.some(t => t.id === target.session)) grants.delete(key);
    }
    for (const [socket, target] of streams) {
      if (target && !(target.kind === 'terminal' ? list.some(t => t.id === target.session)
        : projects().snapshot().some(p => p.id === target.project))) socket.close(1000);
    }
    return { terminals: list, terminalDirectory: { path, version } };
  }

  async function execute(data: ConsoleAction, request: FastifyRequest) {
    if (closed) throw new ProjectError('busy');
    switch (data.action) {
      case 'choose':
      case 'home': {
        if (choosing) throw new ProjectError('pickerFailed');
        choosing = true;
        try {
          const selected = data.action === 'home' ? { path: homedir() } : (await choose('folder'))[0];
          if (!selected) return {};
          const key = await identity(selected.path);
          if (closed || request.raw.aborted) throw new ProjectError('outdated');
          storage().setTerminalDirectory(data.action === 'home' ? undefined : { path: selected.path, identity: key });
          changed();
          return {};
        } finally { choosing = false; }
      }
      case 'split': {
        const source = terminals.get(data.session);
        const { cwd, project } = source.info;
        if (!cwd || cwd !== data.cwd || source.info.service) throw new ProjectError('outdated');
        // The path comes from the live shell. The request only confirms what the user saw.
        const split = (verify?: () => Promise<void>) => terminals.start(project, cwd, async () => {
          await verify?.();
          if (terminals.get(data.session) !== source || source.info.cwd !== cwd) throw new ProjectError('outdated');
        });
        return project === null ? split() : projects().access(project, false, checkout => split(checkout.verify));
      }
      case 'template':
      case 'start': {
        if (data.project === null) {
          const folder = directory();
          return terminals.start(null, folder.path, async () => {
            if (directory().version !== data.version) throw new ProjectError('outdated');
            if (folder.identity && await identity(folder.path).catch(() => '') !== folder.identity) {
              throw new ProjectError('unavailable');
            }
          });
        }
        const relative = data.action === 'template' ? data.relative : '';
        if (relative && (!safePath(relative) || sensitive(relative))) throw new ProjectError('protectedFile');
        return projects().access(data.project, false, checkout => terminals.start(data.project, join(checkout.path, relative), async () => {
          const target = join(checkout.path, relative);
          if (await realpath(target) !== target) throw new ProjectError('protectedFile');
          if (!projects().snapshot().some(p => p.id === checkout.id && p.version === data.version)) throw new ProjectError('outdated');
          await checkout.verify();
        }, data.action === 'template' ? data.name.trim() : undefined));
      }
      case 'rename':
        terminals.rename(data.session, data.name);
        return {};
      case 'removeTerminal': {
        if (data.exited) terminals.clear(data.session);
        else {
          const session = terminals.get(data.session);
          const { info } = session;
          const current = () => data.clients === info.clients && data.joins === info.joins;
          if (!current()) throw new ProjectError('outdated');
          const viewer = request.headers['x-twist-viewer'];
          const kind = info.service ? 'serviceTerminal' : 'idleShell';
          const token = session.token();
          const exclusive = () => typeof viewer === 'string' && !!viewer && soleClient(viewer) &&
            current() && info.clients <= 1 && token === session.token() && !closed && !draining() &&
            ![...streams].some(([socket, target]) => target?.kind === 'terminal' && target.session === info.id &&
              viewers.get(socket) !== viewer);
          const allowed = () => exclusive() && (data.mode !== 'try' || storage().read().skippedConfirmations.includes(kind));
          if (data.mode) {
            const safe = (info.service || await session.idle()) && exclusive();
            if (data.mode === 'try' && (!safe || !allowed())) return { confirm: safe ? 'checked' : 'required' };
            if (!safe) throw new ProjectError('outdated');
          }
          if (info.service) {
            await projects().stopService(info.project!, info.id, data, data.mode ? allowed : undefined);
            terminals.clear(info.id);
          } else if (data.mode) await terminals.exitIdle(info.id);
          else await terminals.endShell(info.id);
          if (data.mode === 'remember') {
            storage().remember(kind);
            changed();
          }
        }
        return {};
      }
      case 'end': {
        const session = terminals.get(data.session);
        if (!session.info.service) throw new ProjectError('outdated');
        await projects().stopService(session.info.project!, data.session);
        return {};
      }
      case 'attach': {
        if (data.kind === 'terminal') terminals.view(data.session);
        else if (!projects().snapshot().some(p => p.id === data.project)) throw new ProjectError('outdated');
        const ticket = randomBytes(32).toString('hex');
        grants.set(ticket, { target: data, origin: request.headers.origin!, expires: Date.now() + 15000 });
        return { ticket };
      }
    }
  }

  app.post<{ Body: ConsoleAction }>(routes.console, {
    bodyLimit: 16384,
    onRequest: async (request, reply) => {
      if (!sameOrigin(request) || request.headers['x-twist-dev'] !== '1') return reply.code(403).send();
    },
    schema: { body: { oneOf: [
      command(['choose', 'home'], {}),
      command(['template'], { project, version: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        relative: { type: 'string', maxLength: 512 }, name: { type: 'string', maxLength: 60, pattern: '^[^\\x00-\\x1f\\x7f]*$' } }),
      command(['start'], { project: { anyOf: [project, { type: 'null' }] }, version: { type: 'string', pattern: '^[0-9a-f]{64}$' } }),
      command(['end'], { session }),
      command(['split'], { session, cwd: { type: 'string', minLength: 1, maxLength: 4096 } }),
      command(['removeTerminal'], { session, clients: { type: 'integer', minimum: 0 },
        joins: { type: 'integer', minimum: 0 }, exited: { type: 'boolean' } }, { mode: { enum: ['try', 'checked', 'remember'] } }),
      command(['rename'], { session, name: { type: 'string', minLength: 1, maxLength: 60 } }),
      command(['attach'], { kind: { const: 'terminal' }, session }),
      command(['attach'], { kind: { const: 'logs' }, project }),
    ] } },
  }, async (request, reply) => {
    try { return await execute(request.body, request); }
    catch (error) {
      return reply.code(409).send({ error: error instanceof ProjectError ? error.message : 'consoleFailed' });
    }
  });

  app.get<{ Querystring: { viewer?: string } }>(routes.stream, {
    websocket: true,
    preValidation: async (request, reply) => {
      if (!sameOrigin(request) || closed) return reply.code(403).send();
    },
  }, (socket, request) => {
    if (closed || draining()) return socket.close(1013);
    streams.set(socket, undefined);
    if (request.query.viewer) viewers.set(socket, request.query.viewer);
    const deadline = setTimeout(() => socket.terminate(), 10000);
    let terminal: ReturnType<ReturnType<typeof terminals.get>['attach']> | undefined;
    let unsubscribe: (() => void) | undefined;
    let outstanding = 0;
    function send(frame: ConsoleFrame) {
      if (socket.readyState !== socket.OPEN) return;
      if (frame.type === 'output') outstanding += frame.text.length;
      // A stalled tab can reconnect from the current screen without blocking another client.
      if (socket.bufferedAmount > 2 * 1024 * 1024 || outstanding > 2 * 1024 * 1024) {
        socket.terminate();
        return;
      }
      socket.send(JSON.stringify(frame));
      if (frame.type === 'exit') socket.close(1000);
    }
    socket.on('pong', () => pending.delete(socket));
    socket.on('error', () => socket.terminate());
    function release() {
      if (!releases.delete(socket)) return;
      clearTimeout(deadline);
      pending.delete(socket);
      streams.delete(socket);
      terminal?.detach();
      unsubscribe?.();
    }
    releases.set(socket, release);
    socket.once('close', release);
    socket.on('message', (raw, binary) => {
      if (binary || closed || socket.readyState !== socket.OPEN) return socket.close(1008);
      try {
        const frame = JSON.parse(raw.toString());
        if (!streams.get(socket)) {
          if (draining() || typeof frame !== 'string') return socket.close(1008);
          const grant = grants.get(frame);
          grants.delete(frame);
          if (!grant || grant.expires <= Date.now() || grant.origin !== request.headers.origin) return socket.close(1008);
          clearTimeout(deadline);
          const { target } = grant;
          streams.set(socket, target);
          if (target.kind === 'terminal') terminal = terminals.view(target.session).attach(send, viewers.get(socket));
          else {
            if (!projects().snapshot().some(p => p.id === target.project)) return socket.close(1008);
            unsubscribe = projects().subscribeLog(target.project, send);
          }
          return;
        }
        if (!terminal || !Array.isArray(frame)) return socket.close(1008);
        const [type, a, b] = frame;
        if (type === 'input' && draining()) return;
        if (type === 'input' && frame.length === 2 && typeof a === 'string') terminal.input(a);
        else if (type === 'resize' && frame.length === 3 && Number.isInteger(a) && a >= 2 && a <= 600 &&
          Number.isInteger(b) && b >= 1 && b <= 300) terminal.fit(a, b);
        else if (type === 'ack' && frame.length === 2 && Number.isInteger(a) && a > 0 && a <= outstanding) outstanding -= a;
        else socket.close(1008);
      } catch { socket.close(1008); }
    });
  });

  const heartbeat = setInterval(() => {
    for (const [key, grant] of grants) if (grant.expires <= Date.now()) grants.delete(key);
    for (const socket of streams.keys()) {
      if (pending.has(socket)) socket.terminate();
      else if (socket.readyState === socket.OPEN) {
        pending.add(socket);
        socket.ping();
      }
    }
  }, 10000).unref();
  app.addHook('preClose', async () => {
    closed = true;
    clearInterval(heartbeat);
    grants.clear();
    for (const [socket, release] of releases) {
      release();
      socket.terminate();
    }
    await terminals.close();
  });
  return {
    snapshot, terminals,
    shared(owner?: string) {
      const live = new Set(terminals.list().filter(s => !s.exit).map(s => s.id));
      return [...streams].some(([socket, target]) => socket.readyState === socket.OPEN &&
        target?.kind === 'terminal' && live.has(target.session) && (!owner || viewers.get(socket) !== owner));
    },
    // Read-only subscriptions and pending tickets never own a running task.
    busy: () => choosing || terminals.busy(),
  };
}
