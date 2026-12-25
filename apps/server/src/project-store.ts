import type { DatabaseSync } from 'node:sqlite';
import type { Manager } from '@twist/types';

export interface Entry {
  id: number;
  path: string;
  identity: string;
  parent: number | null;
  name: string;
  category: string;
  port: number | null;
  manager: Manager;
  script: string;
  signature: string;
}

export function migrateProjects(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT UNIQUE NOT NULL,
      identity TEXT UNIQUE NOT NULL,
      parent INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL,
      port INTEGER UNIQUE CHECK(port BETWEEN 1 AND 65535),
      manager TEXT NOT NULL,
      script TEXT NOT NULL,
      signature TEXT NOT NULL
    ) STRICT;
    PRAGMA user_version = 3;
    COMMIT;
  `);
}

export function projectStore(db: DatabaseSync) {
  const list = db.prepare('SELECT * FROM projects ORDER BY position, id');
  const insert = db.prepare(`INSERT INTO projects
    (path,identity,parent,name,position,port,manager,script,signature)
    VALUES (?,?,?,?,(SELECT coalesce(max(position),0)+1 FROM projects),?,?,?,?)`);
  const update = db.prepare(`UPDATE projects SET name=?,category=?,port=?,manager=?,script=?,signature=? WHERE id=?`);
  const remove = db.prepare('DELETE FROM projects WHERE id=?');
  const order = db.prepare('UPDATE projects SET position=? WHERE id=?');
  function transaction(write: () => void) {
    db.exec('BEGIN IMMEDIATE');
    try {
      write();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    entries: () => list.all() as unknown as Entry[],
    add(entries: Omit<Entry, 'id' | 'category'>[]) {
      transaction(() => {
        for (const e of entries) insert.run(e.path, e.identity, e.parent, e.name, e.port, e.manager, e.script, e.signature);
      });
    },
    save(e: Entry) {
      update.run(e.name, e.category, e.port, e.manager, e.script, e.signature, e.id);
    },
    remove(id: number) { remove.run(id); },
    reorder(ids: number[]) {
      transaction(() => ids.forEach((id, index) => order.run(index, id)));
    },
  };
}

export type ProjectStore = ReturnType<typeof projectStore>;
