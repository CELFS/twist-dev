import type { FastifyInstance } from 'fastify';
import { routes } from '@twist/core';
import type { ProjectAction } from '@twist/types';
import { ProjectError } from './directories.ts';
import type { createProjects } from './projects.ts';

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

export function projectRoutes(app: FastifyInstance, projects: () => ReturnType<typeof createProjects>) {
  app.post<{ Body: ProjectAction }>(routes.projects, {
    schema: { body: { oneOf: [
      command(['choose'], { source: { enum: ['folder', 'workspace'] } }),
      command(['import'], {
        token: text, indexes: { type: 'array', uniqueItems: true, minItems: 1, items: { type: 'integer', minimum: 0 } },
      }),
      command(['stop', 'reveal', 'open'], { id }),
      command(['start', 'restart', 'remove', 'syncEnv', 'install'], { id, version }),
      command(['move'], { id, target: id, after: { type: 'boolean' } }),
      command(['save'], {
        id, version, name: text, group: text, script: text, manager: { enum: ['pnpm', 'npm', 'yarn'] },
        port: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 1, maximum: 65535 }] },
      }),
    ] } },
  }, async (request, reply) => {
    if (!request.headers.origin || request.headers['x-twist-dev'] !== '1') return reply.code(403).send();
    try {
      const result = await projects().execute(request.body);
      if (!result) return reply.code(204).send();
      return result;
    } catch (error) {
      return reply.code(409).send({ error: error instanceof ProjectError ? error.message : 'projectFailed' });
    }
  });
}
