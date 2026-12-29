import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { ReviewItem, ReviewStatus } from '@twist/types';
import { digest } from './directories.ts';

type Change =
  | { mode: 'upsert' | 'replace'; items: ReviewItem[] }
  | { mode: 'remove' | 'reorder'; ids: string[] }
  | { mode: 'merge'; ids: string[]; item: ReviewItem }
  | { mode: 'restore'; backup: string };
export type ChecklistRequest =
  | { action: 'query'; backup?: string }
  | { action: 'backups'; before?: number }
  | ({ action: 'preview' } | { action: 'apply' }) & { revision: string; requestId: string; change: Change };

type Result = {
  scope: string; version: string; revision?: string; items?: Row[]; backup?: string;
  backups?: Record<string, unknown>[]; replayed?: boolean; changed?: number;
  diff?: { added: string[]; updated: string[]; removed: string[]; retest: string[]; reordered: boolean; order: string[] };
};
type Content = { item: ReviewItem; sources: string[] };
type Row = Content & { revision: number; passed: boolean; status: ReviewStatus };

export function reviewStatus(passed: boolean, feedback: unknown): ReviewStatus {
  return passed ? 'passed' : feedback && feedback !== 'open' ? 'processing' : 'open';
}

export class ChecklistError extends Error {
  status: number;
  constructor(code: string, status = 400) {
    super(code);
    this.status = status;
  }
}

function unique(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new ChecklistError('duplicateId');
}

function sameCheck({ groupPath: _left, ...left }: ReviewItem, { groupPath: _right, ...right }: ReviewItem) {
  return isDeepStrictEqual(left, right);
}

// A merge records the old keys. Feedback, fixes and captures stay on their original rows.
function plan(rows: Row[], change: Change, snapshot: (backup: string) => Row[], valid: (item: ReviewItem) => boolean) {
  const current = new Map(rows.map(row => [row.item.id, row]));
  const next = new Map<string, Content>(current);
  const put = (item: ReviewItem, sources = current.get(item.id)?.sources ?? []) => {
    const { id, title, note, steps, expected } = item;
    if (![title, note, steps, expected].every(value => value.trim())) throw new ChecklistError('emptyText');
    if (!valid(item)) throw new ChecklistError('invalidPage');
    next.set(id, { item, sources });
  };
  if (change.mode === 'restore') return snapshot(change.backup);
  if ('items' in change) {
    unique(change.items.map(i => i.id));
    if (change.mode === 'replace') next.clear();
    for (const item of change.items) put(item);
  } else {
    unique(change.ids);
    if (change.ids.some(id => !current.has(id))) throw new ChecklistError('unknownOrProtectedId');
    if (change.mode === 'reorder') {
      if (change.ids.length !== current.size) throw new ChecklistError('incompleteOrder');
      return change.ids.map(id => current.get(id)!);
    }
    if (change.mode === 'merge') {
      const target = change.item.id;
      if (change.ids.includes(target) || (!current.has(target) && change.ids.length < 2)) {
        throw new ChecklistError('invalidMerge');
      }
      put(change.item, [...(current.get(target)?.sources ?? []),
        ...change.ids.flatMap(id => [id, ...current.get(id)!.sources])]);
    }
    for (const id of change.ids) next.delete(id);
  }
  return [...next.values()];
}

export function checklistStore(db: DatabaseSync, valid: (scope: string, item: ReviewItem) => boolean) {
  db.exec(`CREATE TABLE IF NOT EXISTS review_order (
    scope TEXT NOT NULL, version TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL,
    sources TEXT NOT NULL CHECK(json_valid(sources)), PRIMARY KEY(scope,version,id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS review_backups (
    sequence INTEGER PRIMARY KEY, scope TEXT NOT NULL, version TEXT NOT NULL, backup TEXT NOT NULL,
    created INTEGER NOT NULL, mode TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
    UNIQUE(scope,version,backup)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS review_backup_list ON review_backups(scope,version,sequence);
  CREATE TABLE IF NOT EXISTS review_receipts (
    scope TEXT NOT NULL, version TEXT NOT NULL, request TEXT NOT NULL, fingerprint TEXT NOT NULL,
    receipt TEXT NOT NULL CHECK(json_valid(receipt)), PRIMARY KEY(scope,version,request)
  ) STRICT;
  CREATE TEMP VIEW IF NOT EXISTS active_review_items AS
    SELECT i.*, o.sources, coalesce(o.position,i.rowid) AS position, i.rowid AS original
    FROM review_items i LEFT JOIN review_order o USING(scope,version,id)
    WHERE o.position IS NULL OR o.position >= 0`);
  const editable = "scope=? AND version=? AND localized=0 AND json_type(payload,'$.pageInfo') IS NULL";
  // Reuse the imported rows' original slots. Generated pages and built-ins retain their own positions.
  const slots = db.prepare(`SELECT rowid AS slot FROM review_items WHERE ${editable}
    AND id IN (SELECT value FROM json_each(?)) ORDER BY rowid`);
  const read = db.prepare(`SELECT payload,revision,passed,sources,
    (SELECT json_extract(f.payload,'$.status') FROM review_feedback f
      WHERE f.scope=i.scope AND f.version=i.version AND f.id=i.id ORDER BY f.revision DESC LIMIT 1) AS feedback
    FROM active_review_items i
    WHERE ${editable} ORDER BY position,original`);
  const lookup = db.prepare('SELECT payload FROM review_backups WHERE scope=? AND version=? AND backup=?');
  const list = db.prepare(`SELECT sequence,backup,created,mode,json_array_length(payload) AS count FROM review_backups
    WHERE scope=? AND version=? AND sequence<? ORDER BY sequence DESC LIMIT 50`);
  const latest = db.prepare('SELECT max(sequence) AS sequence FROM review_backups WHERE scope=? AND version=?');
  const backup = db.prepare('INSERT INTO review_backups(scope,version,backup,created,mode,payload) VALUES (?,?,?,?,?,?)');
  const replay = db.prepare('SELECT fingerprint,receipt FROM review_receipts WHERE scope=? AND version=? AND request=?');
  const remember = db.prepare('INSERT INTO review_receipts VALUES (?,?,?,?,?)');
  const find = db.prepare(`SELECT i.payload,i.localized,i.passed,o.position,o.sources FROM review_items i
    LEFT JOIN review_order o USING(scope,version,id) WHERE i.scope=? AND i.version=? AND i.id=?`);
  const order = db.prepare(`INSERT INTO review_order VALUES (?,?,?,?,?)
    ON CONFLICT(scope,version,id) DO UPDATE SET position=excluded.position,sources=excluded.sources
    WHERE position<>excluded.position OR sources<>excluded.sources`);
  const insert = db.prepare('INSERT INTO review_items(scope,version,id,payload) VALUES (?,?,?,?)');
  const update = db.prepare(`UPDATE review_items SET payload=?,revision=revision+1,
    passed=CASE WHEN ? THEN 0 ELSE passed END WHERE scope=? AND version=? AND id=?`);

  function run(scope: string, version: string, data: ChecklistRequest | { action: 'import'; items: ReviewItem[] }): Result {
    const key = [scope, version] as const;
    const snapshot = (token: string): Row[] => {
      const row = lookup.get(...key, token);
      if (!row) throw new ChecklistError('unknownBackup', 404);
      return JSON.parse(String(row.payload));
    };
    if (data.action === 'import' && !data.items.length) throw new ChecklistError('emptyList');
    if (data.action === 'backups') {
      return { scope, version, backups: list.all(...key, data.before ?? Number.MAX_SAFE_INTEGER) };
    }
    const readRows = (): Row[] => read.all(...key).map(row => ({
      item: JSON.parse(String(row.payload)), revision: Number(row.revision), passed: !!row.passed,
      status: reviewStatus(!!row.passed, row.feedback),
      sources: JSON.parse(String(row.sources ?? '[]')),
    }));
    // Include the last backup so returning to an empty list cannot revive an old revision.
    const token = (items: Row[]) => digest([scope, version, latest.get(...key)!.sequence, items]);
    const rows = readRows();
    const revision = token(rows);
    if (data.action === 'query') {
      return data.backup ? { scope, version, backup: data.backup, items: snapshot(data.backup) } :
        { scope, version, revision, items: rows };
    }
    const change: Change = data.action === 'import' ? { mode: 'upsert', items: data.items } : data.change;
    const fingerprint = data.action === 'apply' ? digest([data.revision, change]) : '';
    if (data.action === 'apply') {
      const prior = replay.get(...key, data.requestId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new ChecklistError('requestIdConflict', 409);
        return { ...JSON.parse(String(prior.receipt)), replayed: true };
      }
    }
    if (data.action !== 'import' && data.revision !== revision) throw new ChecklistError('revisionConflict', 409);
    const next = plan(rows, change, snapshot, item => valid(scope, item));
    const current = new Map(rows.map(row => [row.item.id, row]));
    const ids = next.map(row => row.item.id);
    const retained = new Set(ids);
    const removed = rows.filter(row => !retained.has(row.item.id)).map(row => row.item.id);
    const added: string[] = [];
    const updated: string[] = [];
    const retest: string[] = [];
    const writes = new Map<string, 'insert' | 'reset' | 'reactivate' | 'regroup'>();
    for (const { item, sources } of next) {
      const old = current.get(item.id);
      if (old) {
        const unchanged = sameCheck(item, old.item) && isDeepStrictEqual(sources, old.sources);
        if (unchanged && isDeepStrictEqual(item.groupPath, old.item.groupPath)) continue;
        updated.push(item.id);
        writes.set(item.id, unchanged ? 'regroup' : 'reset');
        if (!unchanged && old.passed) retest.push(item.id);
      } else {
        added.push(item.id);
        const row = find.get(...key, item.id);
        if (!row) {
          if (/^page-[a-f0-9]{64}$/.test(item.id)) throw new ChecklistError('reservedId');
          writes.set(item.id, 'insert');
          continue;
        }
        if (change.mode !== 'restore' || row.position !== -1 || row.localized) throw new ChecklistError('reservedId');
        // Never write a verdict from a backup. Only an unchanged archived row keeps its own result.
        const same = sameCheck(item, JSON.parse(String(row.payload))) &&
          isDeepStrictEqual(sources, JSON.parse(String(row.sources)));
        writes.set(item.id, same ? 'reactivate' : 'reset');
        if (!same && row.passed) retest.push(item.id);
      }
    }
    const previous = rows.filter(row => retained.has(row.item.id)).map(row => row.item.id);
    const moved = ids.filter(id => current.has(id)).filter((id, index) => id !== previous[index]);
    const reordered = moved.length > 0;
    const changed = removed.length + writes.size + moved.filter(id => !writes.has(id)).length;
    const diff = { added, updated, removed, retest, reordered, order: ids };
    if (data.action === 'preview') return { scope, version, revision, diff };
    const modified = changed > 0;
    if (modified) {
      backup.run(...key, revision, Date.now(), change.mode, JSON.stringify(rows));
      for (const id of removed) {
        const row = current.get(id)!;
        order.run(...key, id, -1, JSON.stringify(row.sources));
        update.run(JSON.stringify(row.item), 0, ...key, id);
      }
      for (const { item } of next) {
        const write = writes.get(item.id);
        if (write === 'insert') insert.run(...key, item.id, JSON.stringify(item));
        else if (write) update.run(JSON.stringify(item), Number(write === 'reset'), ...key, item.id);
      }
      const positions = slots.all(...key, JSON.stringify(ids));
      next.forEach(({ item, sources }, index) => {
        order.run(...key, item.id, positions[index]!.slot!, JSON.stringify(sources));
      });
    }
    const result = { scope, version, changed, diff, backup: modified ? revision : undefined,
      revision: modified && data.action === 'apply' ? token(readRows()) : revision };
    if (data.action === 'apply') remember.run(...key, data.requestId, fingerprint, JSON.stringify(result));
    return result;
  }

  return (scope: string, version: string, data: Parameters<typeof run>[2]) => {
    db.exec(data.action === 'apply' || data.action === 'import' ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = run(scope, version, data);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
}
