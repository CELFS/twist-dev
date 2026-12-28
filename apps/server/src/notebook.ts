import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { routes } from '@twist/core';
import type { Note } from '@twist/types';
import type { openPreferences } from './preferences.ts';

function valid(note: Note) {
  return note.title.trim() && note.version.trim() && note.blocks.some(b => b.value.trim()) &&
    note.blocks.every(b => b.kind === 'image'
      ? b.value.startsWith('data:image/png;base64,iVBORw0KGgo') && !/[^A-Za-z0-9+/=]/.test(b.value.slice(22))
      : b.value.length <= 32000);
}

export function notebook(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS notebook (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project INTEGER NOT NULL, revision INTEGER NOT NULL,
    metadata TEXT NOT NULL CHECK(json_valid(metadata)), blocks TEXT NOT NULL CHECK(json_valid(blocks))
  ) STRICT`);
  const list = db.prepare('SELECT id,project,revision,metadata FROM notebook WHERE project=? ORDER BY id DESC');
  const read = db.prepare('SELECT * FROM notebook WHERE project=? AND id=?');
  const create = db.prepare('INSERT INTO notebook(project,revision,metadata,blocks) VALUES (?,1,?,?)');
  const update = db.prepare('UPDATE notebook SET revision=revision+1,metadata=?,blocks=? WHERE project=? AND id=? AND revision=?');
  const unpack = (row: Record<string, unknown>) => ({
    ...JSON.parse(String(row.metadata)), id: row.id, project: row.project, revision: row.revision,
  });
  return {
    list: (project: number) => list.all(project).map(unpack),
    read(project: number, id: number): Note | undefined {
      const row = read.get(project, id);
      if (row) return { ...unpack(row), blocks: JSON.parse(String(row.blocks)) };
    },
    save(note: Note) {
      if (!valid(note)) return;
      const { id, project, revision, blocks, ...rest } = note;
      const meta = JSON.stringify(rest);
      const data = JSON.stringify(blocks);
      if (!id && !revision) return { id: Number(create.run(project, meta, data).lastInsertRowid), revision: 1 };
      if (update.run(meta, data, project, id, revision).changes) return { id, revision: revision + 1 };
    },
  };
}

export function notebookRoutes(app: FastifyInstance, storage: () => ReturnType<typeof openPreferences>) {
  const number = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const text = { type: 'string', maxLength: 256 };
  const fields = (properties: Record<string, unknown>) => ({
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  });
  const note = fields({ id: number, project: number, revision: number, version: text, title: text, check: text,
    kind: { enum: ['capture'] }, blocks: { type: 'array', maxItems: 200, items: fields({
      kind: { enum: ['image', 'mark', 'text'] }, value: { type: 'string', maxLength: 8 * 1024 * 1024 },
    }) },
  });
  type Action = { action: 'list'; project: number } | { action: 'read'; project: number; id: number } | { action: 'save'; note: Note };
  app.post<{ Body: Action }>(routes.notebook, { bodyLimit: 24 * 1024 * 1024, schema: { body: { oneOf: [
    fields({ action: { const: 'list' }, project: number }),
    fields({ action: { const: 'read' }, project: number, id: number }),
    fields({ action: { const: 'save' }, note }),
  ] } } }, async (request, reply) => {
    if (!request.headers.origin || request.headers['x-twist-dev'] !== '1') return reply.code(403).send();
    const body = request.body;
    const project = body.action === 'save' ? body.note.project : body.project;
    const store = storage();
    if (!store.projects.entries().some(entry => entry.id === project)) return reply.code(404).send();
    if (body.action === 'list') return store.notes.list(project);
    if (body.action === 'read') return store.notes.read(project, body.id) ?? reply.code(404).send();
    return store.notes.save(body.note) ?? reply.code(409).send();
  });
}
