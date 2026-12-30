import type { FastifyInstance } from 'fastify';
import { projectHomepage, routes } from '@twist/core';
import type { ProjectAction } from '@twist/types';
import { ProjectError } from './directories.ts';
import { openTarget } from './platform.ts';
import type { createProjects } from './projects.ts';
import type { openPreferences } from './preferences.ts';
import { saveReview } from './previews.ts';

const id = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const text = { type: 'string' };
const version = { type: 'string', pattern: '^[0-9a-f]{64}$' };
function command(actions: ProjectAction['action'][], fields: Record<string, unknown>) {
  return {
    type: 'object', additionalProperties: false,
    required: ['action', ...Object.keys(fields)],
    properties: { action: { enum: actions }, ...fields },
  };
}

export function projectRoutes(app: FastifyInstance, projects: () => ReturnType<typeof createProjects>,
  storage: () => ReturnType<typeof openPreferences>, broadcast: () => void) {
  const groups = { type: 'array', minItems: 1, items: {
    type: 'object', additionalProperties: false, required: ['name', 'collapsed', 'ids'],
    properties: { name: text, collapsed: { type: 'boolean' }, ids: { type: 'array', items: id, uniqueItems: true } },
  } };
  const order = { type: 'array', minItems: 2, uniqueItems: true, items: id };
  const revision = { type: 'integer', minimum: 0 };
  app.post<{ Body: ProjectAction }>(routes.projects, {
    schema: { body: { oneOf: [
      command(['saveReview'], {
        revision, config: { type: 'object' }, bindings: { type: 'object', additionalProperties: id },
      }),
      command(['preview', 'previewForeground', 'previewBackground', 'startSelected'], {
        revision, path: text, targets: { type: 'array', minItems: 1, items: {
          type: 'object', required: ['id', 'version'], additionalProperties: false, properties: { id, version },
        } },
      }),
      command(['stopSelected'], { ids: { type: 'array', minItems: 1, uniqueItems: true, items: id } }),
      command(['choose'], { source: { enum: ['folder', 'workspace'] } }),
      command(['revealCandidate'], { token: text, index: { type: 'integer', minimum: 0 } }),
      { ...command(['import'], {
        group: { type: 'string', maxLength: 100, pattern: '^[^\\x00-\\x1f\\x7f]*$' },
        token: text, indexes: { type: 'array', uniqueItems: true, minItems: 1, items: { type: 'integer', minimum: 0 } },
      }), required: ['action', 'token', 'indexes'] },
      command(['stop', 'reveal', 'open'], { id }),
      command(['orderFocus'], { before: order, ids: order }),
      command(['focus'], { id, focused: { type: 'boolean' } }),
      command(['openHomepage'], { id, version, homepage: { type: 'string', maxLength: 262 } }),
      command(['start', 'remove', 'syncEnv', 'install'], { id, version }),
      command(['restart'], { id, version, session: { type: 'string', pattern: '^[0-9a-f]{48}$' } }),
      command(['organize'], { before: groups, groups }),
      command(['move'], { id, target: id, after: { type: 'boolean' } }),
      command(['save'], {
        id, version, mainReminder: { type: 'boolean' }, name: text, group: { anyOf: [text, { type: 'null' }] }, script: text, manager: { enum: ['pnpm', 'npm', 'yarn'] },
        port: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 1, maximum: 65535 }] },
      }),
    ] } },
  }, async (request, reply) => {
    if (!request.headers.origin || request.headers['x-twist-dev'] !== '1') return reply.code(403).send();
    try {
      const action = request.body;
      if (action.action === 'openHomepage') {
        const rows = projects().snapshot();
        const project = rows.find(p => p.id === action.id && p.version === action.version);
        const homepage = project && projectHomepage(project, rows, storage().review());
        if (!homepage || homepage !== action.homepage) throw new ProjectError('outdated');
        await openTarget(homepage, { timeout: 8000 });
        return reply.code(204).send();
      }
      if (action.action === 'saveReview') {
        saveReview(storage(), action);
        broadcast();
        return reply.code(204).send();
      }
      if ('targets' in action || action.action === 'stopSelected') {
        if ('targets' in action && action.revision !== storage().review().revision) throw new ProjectError('reviewChanged');
        projects().previews.submit(action);
        return reply.code(204).send();
      }
      const result = await projects().execute(action);
      if (!result) return reply.code(204).send();
      return result;
    } catch (error) {
      return reply.code(409).send({ error: error instanceof ProjectError ? error.message : 'projectFailed' });
    }
  });
}
