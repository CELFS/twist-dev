import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { routes } from '@twist/core';
import { safePath, sensitive } from './git/changes.mjs';
import type { Note } from '@twist/types';
import type { openPreferences } from './preferences.ts';

function valid(note: Note) {
  if (note.kind === 'template' || note.kind === 'run') {
    return note.title.trim() && note.steps.length && !note.blocks.length && note.steps.every(s =>
      s.title.trim() && (!s.file || safePath(s.file) && !sensitive(s.file)));
  }
  const daily = note.kind !== 'capture';
  if (daily && (!/^\d{4}-\d{2}-\d{2}$/.test(note.day) || !Number.isFinite(Date.parse(note.day)) ||
    new Date(note.day).toISOString().slice(0, 10) !== note.day)) return false;
  return note.title.trim() && (daily || note.version.trim() && note.blocks.some(b => b.value.trim())) &&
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
  const kind = db.prepare("SELECT json_extract(metadata, '$.kind') AS kind FROM notebook WHERE project=? AND id=?");
  const create = db.prepare('INSERT INTO notebook(project,revision,metadata,blocks) VALUES (?,1,?,?)');
  const update = db.prepare('UPDATE notebook SET revision=revision+1,metadata=?,blocks=? WHERE project=? AND id=? AND revision=?');
  const unpack = (row: Record<string, unknown>) => ({
    day: '', done: false, steps: [], original: '', template: 0, ...JSON.parse(String(row.metadata)), id: row.id, project: row.project, revision: row.revision,
  });
  return {
    list: (project: number) => list.all(project).map(unpack).map(({ original, steps, ...index }) => index),
    read(project: number, id: number): Note | undefined {
      const row = read.get(project, id);
      if (row) {
        const { words, ...note } = unpack(row);
        return { ...note, blocks: JSON.parse(String(row.blocks)) } as Note;
      }
    },
    save(note: Note) {
      if (!valid(note)) return;
      if (note.kind === 'run' && !note.id && kind.get(note.project, note.template)?.kind !== 'template') return;
      if (note.steps.some(step => step.evidence && kind.get(note.project, step.evidence)?.kind !== 'capture')) return;
      const { id, project, revision, blocks, ...rest } = note;
      const meta = JSON.stringify({ ...rest, words: blocks.filter(b => b.kind !== 'image').map(b => b.value).join(' ') });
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
    original: { type: 'string', maxLength: 200000 }, template: number,
    steps: { type: 'array', maxItems: 200, items: fields({
      title: text, instruction: { type: 'string', maxLength: 4096 }, file: { type: 'string', maxLength: 1024 },
      done: { type: 'boolean' }, evidence: number, check: text,
    }) },
    day: { type: 'string', maxLength: 10 }, done: { type: 'boolean' }, kind: { enum: ['capture', 'work', 'todo', 'private', 'template', 'run'] }, blocks: { type: 'array', maxItems: 200, items: fields({
      kind: { enum: ['image', 'mark', 'text'] }, value: { type: 'string', maxLength: 8 * 1024 * 1024 },
    }) },
  });
  type Action = { action: 'report'; from: string; to: string } | { action: 'list'; project: number } | { action: 'read'; project: number; id: number } | { action: 'save'; note: Note };
  app.post<{ Body: Action }>(routes.notebook, { bodyLimit: 24 * 1024 * 1024, schema: { body: { oneOf: [
    fields({ action: { const: 'report' }, from: text, to: text }),
    fields({ action: { const: 'list' }, project: number }),
    fields({ action: { const: 'read' }, project: number, id: number }),
    fields({ action: { const: 'save' }, note }),
  ] } } }, async (request, reply) => {
    if (!request.headers.origin || request.headers['x-twist-dev'] !== '1') return reply.code(403).send();
    const body = request.body;
    const store = storage();
    if (body.action === 'report') {
      return store.projects.entries().flatMap(entry => store.notes.list(entry.id)
        .filter(n => (n.kind === 'work' || n.kind === 'todo') && n.day >= body.from && n.day <= body.to)
        .map(({ words, ...row }) => ({ ...row, name: entry.name })));
    }
    const project = body.action === 'save' ? body.note.project : body.project;
    if (!store.projects.entries().some(entry => entry.id === project)) return reply.code(404).send();
    if (body.action === 'list') return store.notes.list(project);
    if (body.action === 'read') return store.notes.read(project, body.id) ?? reply.code(404).send();
    return store.notes.save(body.note) ?? reply.code(409).send();
  });
}
