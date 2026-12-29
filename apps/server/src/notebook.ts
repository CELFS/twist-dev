import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { routes } from '@twist/core';
import { safePath, sensitive } from './git/changes.mjs';
import { isDeepStrictEqual } from 'node:util';
import type { Note, NoteIndex } from '@twist/types';
import type { openPreferences } from './preferences.ts';

const dailyKinds = ['work', 'todo', 'private'];

function valid(note: Note) {
  if (note.kind === 'template' || note.kind === 'run') {
    return note.title.trim() && note.steps.length && !note.blocks.length && note.steps.every(s =>
      s.title.trim() && (!s.file || safePath(s.file) && !sensitive(s.file)));
  }
  const daily = dailyKinds.includes(note.kind);
  if (daily && (!/^\d{4}-\d{2}-\d{2}$/.test(note.day) || !Number.isFinite(Date.parse(note.day)) ||
    new Date(note.day).toISOString().slice(0, 10) !== note.day)) return false;
  const content = note.blocks.some(b => b.value.trim());
  return (daily ? note.id > 0 || note.title.trim() || content : note.title.trim() && note.version.trim() && content) &&
    note.blocks.every(b => b.kind === 'image'
      ? b.value.startsWith('data:image/png;base64,iVBORw0KGgo') && !/[^A-Za-z0-9+/=]/.test(b.value.slice(22))
      : b.value.length <= (daily ? 200000 : 32000));
}

export function notebook(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS notebook (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project INTEGER NOT NULL, revision INTEGER NOT NULL,
    metadata TEXT NOT NULL CHECK(json_valid(metadata)), blocks TEXT NOT NULL CHECK(json_valid(blocks))
  ) STRICT`);
  // A lost create response can be retried even after the window has reloaded.
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS notebook_creation ON notebook(project,json_extract(metadata,'$.creation'))");
  // Retain only the creation token so a delayed retry cannot recreate a deleted note.
  db.exec(`CREATE TABLE IF NOT EXISTS deleted_note_tokens (
    project INTEGER NOT NULL, token TEXT NOT NULL, PRIMARY KEY(project, token)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS remember_deleted_note AFTER DELETE ON notebook
    WHEN json_extract(OLD.metadata,'$.creation') IS NOT NULL
    BEGIN
      INSERT OR IGNORE INTO deleted_note_tokens VALUES (OLD.project,json_extract(OLD.metadata,'$.creation'));
    END`);
  const deleted = db.prepare('SELECT 1 FROM deleted_note_tokens WHERE project=? AND token=?');
  const remove = db.prepare(`DELETE FROM notebook WHERE project=? AND id=? AND revision=?
    AND json_extract(metadata,'$.kind') IN ('work','todo','private')`);
  const existing = db.prepare("SELECT * FROM notebook WHERE project=? AND json_extract(metadata,'$.creation')=?");
  const list = db.prepare('SELECT id,project,revision,metadata FROM notebook WHERE project=? ORDER BY id DESC');
  const read = db.prepare('SELECT * FROM notebook WHERE project=? AND id=?');
  const kind = db.prepare("SELECT json_extract(metadata, '$.kind') AS kind FROM notebook WHERE project=? AND id=?");
  const create = db.prepare('INSERT INTO notebook(project,revision,metadata,blocks) VALUES (?,1,?,?)');
  const update = db.prepare('UPDATE notebook SET revision=revision+1,metadata=?,blocks=? WHERE project=? AND id=? AND revision=?');
  const unpack = (row: Record<string, unknown>) => ({
    day: '', done: false, steps: [], original: '', template: 0, ...JSON.parse(String(row.metadata)), id: row.id, project: row.project, revision: row.revision,
  });
  function decode(row: Record<string, unknown>): Note {
    const { words, preview, createdAt, updatedAt, archived, creation, ...note } = unpack(row);
    return { ...note, blocks: JSON.parse(String(row.blocks)) } as Note;
  }
  function listNotes(project: number): NoteIndex[] {
    return list.all(project).map(unpack).map(({ original, steps, creation, ...index }) => index);
  }
  const archive = db.prepare("UPDATE notebook SET revision=revision+1,metadata=json_set(metadata,'$.archived',json(?)) WHERE project=? AND id=? AND revision=?");
  return {
    list: listNotes,
    read(project: number, id: number): Note | undefined {
      const row = read.get(project, id);
      if (row) return decode(row);
    },
    remove(project: number, id: number, revision: number) {
      return remove.run(project, id, revision).changes;
    },
    archive(project: number, id: number, revision: number, archived: boolean) {
      const row = kind.get(project, id);
      return row && dailyKinds.includes(String(row.kind)) &&
        archive.run(JSON.stringify(archived), project, id, revision).changes;
    },
    save(note: Note, token?: string) {
      if (!valid(note) || (!note.id && token && deleted.get(note.project, token))) return;
      if (note.kind === 'run' && !note.id && kind.get(note.project, note.template)?.kind !== 'template') return;
      if (note.steps.some(step => step.evidence && kind.get(note.project, step.evidence)?.kind !== 'capture')) return;
      const { id, project, revision, blocks, ...rest } = note;
      const row = id ? read.get(project, id) : token ? existing.get(project, token) : undefined;
      if (!row && (id || revision)) return;
      const previous = row && unpack(row);
      const daily = dailyKinds.includes(note.kind);
      if (row) {
        if (previous.archived || daily !== dailyKinds.includes(previous.kind)) return;
        const same = isDeepStrictEqual(decode(row), { ...note, id: row.id, revision: row.revision });
        if (same && (revision === row.revision || revision + 1 === row.revision))
          return { id: Number(row.id), revision: Number(row.revision) };
        if (!id || revision !== row.revision) return;
      }
      const now = Date.now();
      // The journal date on older notes was editable and is not a creation time.
      const meta = JSON.stringify({ ...rest, creation: id ? previous.creation : token,
        createdAt: id ? previous.createdAt : now, updatedAt: now,
        preview: daily ? blocks.map(b => ({ kind: b.kind, value: b.kind === 'image' ? '' : b.value.slice(0, 240) })) : undefined,
        words: blocks.filter(b => b.kind !== 'image').map(b => b.value).join(' ') });
      const data = JSON.stringify(blocks);
      if (!id) return { id: Number(create.run(project, meta, data).lastInsertRowid), revision: 1 };
      if (update.run(meta, data, project, id, revision).changes) return { id, revision: revision + 1 };
    },
  };
}

export function notebookRoutes(app: FastifyInstance, storage: () => ReturnType<typeof openPreferences>, changed: () => void) {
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
      kind: { enum: ['image', 'mark', 'text', 'task', 'checked', 'code'] }, value: { type: 'string', maxLength: 8 * 1024 * 1024 },
    }) },
  });
  type Action = { action: 'report'; from: string; to: string } | { action: 'list'; project: number } | { action: 'read'; project: number; id: number } |
    { action: 'daily'; projects: number[]; count: boolean } |
    { action: 'delete'; project: number; id: number; revision: number } |
    { action: 'archive'; project: number; id: number; revision: number; archived: boolean } |
    { action: 'save'; note: Note } | { action: 'record'; note: Note; token: string };
  app.post<{ Body: Action }>(routes.notebook, { bodyLimit: 24 * 1024 * 1024, schema: { body: { oneOf: [
    fields({ action: { const: 'report' }, from: text, to: text }),
    fields({ action: { const: 'list' }, project: number }),
    fields({ action: { const: 'daily' }, projects: { type: 'array', uniqueItems: true, items: number }, count: { type: 'boolean' } }),
    fields({ action: { const: 'read' }, project: number, id: number }),
    fields({ action: { const: 'delete' }, project: number, id: number, revision: number }),
    fields({ action: { const: 'save' }, note }),
    fields({ action: { const: 'record' }, note, token: { type: 'string', pattern: '^[0-9a-f]{32}$' } }),
    fields({ action: { const: 'archive' }, project: number, id: number, revision: number, archived: { type: 'boolean' } }),
  ] } } }, async (request, reply) => {
    if (!request.headers.origin || request.headers['x-twist-dev'] !== '1') return reply.code(403).send();
    const body = request.body;
    const store = storage();
    if (body.action === 'daily') {
      const ids = new Set(body.projects);
      const rows = store.projects.entries().filter(entry => ids.has(entry.id))
        .flatMap(entry => store.notes.list(entry.id).filter(row => dailyKinds.includes(row.kind)));
      return body.count ? rows.filter(row => !row.archived).length : rows;
    }
    if (body.action === 'report') {
      return store.projects.entries().flatMap(entry => store.notes.list(entry.id)
        .filter(n => !n.archived && (n.kind === 'work' || n.kind === 'todo') && n.day >= body.from && n.day <= body.to)
        .map(({ words, preview, ...row }) => ({ ...row, words: words?.slice(0, 64), name: entry.name })));
    }
    const project = body.action === 'save' || body.action === 'record' ? body.note.project : body.project;
    if (!store.projects.entries().some(entry => entry.id === project)) return reply.code(404).send();
    if (body.action === 'list') return store.notes.list(project);
    if (body.action === 'read') return store.notes.read(project, body.id) ?? reply.code(404).send();
    const result = body.action === 'delete' ? store.notes.remove(project, body.id, body.revision)
      : body.action === 'archive' ? store.notes.archive(project, body.id, body.revision, body.archived)
      : store.notes.save(body.note, body.action === 'record' ? body.token : undefined);
    if (!result) return reply.code(409).send();
    changed();
    return body.action === 'archive' || body.action === 'delete' ? { ok: true } : result;
  });
}
