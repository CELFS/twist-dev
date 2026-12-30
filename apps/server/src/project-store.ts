import type { DatabaseSync } from 'node:sqlite';
import type { Manager, ProjectGroup } from '@twist/types';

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
  mainReminder?: number;
  focused?: number;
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

export function sameGroupOrder(before: ProjectGroup[], next: ProjectGroup[]) {
  return before.length === next.length && before.every((g, i) =>
    g.name === next[i]?.name && g.ids.join() === next[i]?.ids.join());
}

export function projectStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS main_reminders (
    project INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
  ) STRICT`);
  const enableReminder = db.prepare('INSERT OR IGNORE INTO main_reminders VALUES (?)');
  const disableReminder = db.prepare('DELETE FROM main_reminders WHERE project=?');
  db.exec(`CREATE TABLE IF NOT EXISTS focused_projects (
    project INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
  ) STRICT`);
  // Keep membership compatible with existing workspaces. Only a manual reorder writes ranks.
  db.exec(`CREATE TABLE IF NOT EXISTS focus_order (
    project INTEGER PRIMARY KEY REFERENCES focused_projects(project) ON DELETE CASCADE,
    position INTEGER NOT NULL
  ) STRICT`);
  const focused = db.prepare(`SELECT f.project FROM focused_projects f
    JOIN projects p ON p.id=f.project LEFT JOIN focus_order o ON o.project=f.project
    ORDER BY o.position IS NULL, o.position, p.position, p.id`);
  const focusOrder = () => focused.all().map(row => Number(row.project));
  const rank = db.prepare('INSERT OR REPLACE INTO focus_order(project,position) VALUES (?,?)');
  const focus = db.prepare('INSERT OR IGNORE INTO focused_projects VALUES (?)');
  const unfocus = db.prepare('DELETE FROM focused_projects WHERE project=?');
  const list = db.prepare(`SELECT projects.*, main_reminders.project IS NOT NULL AS mainReminder,
    focused_projects.project IS NOT NULL AS focused FROM projects
    LEFT JOIN main_reminders ON main_reminders.project=id
    LEFT JOIN focused_projects ON focused_projects.project=id ORDER BY position, id`);
  const insert = db.prepare(`INSERT INTO projects
    (path,identity,parent,name,category,position,port,manager,script,signature)
    VALUES (?,?,?,?,?,(SELECT coalesce(max(position),0)+1 FROM projects),?,?,?,?)`);
  const update = db.prepare(`UPDATE projects SET name=?,category=?,port=?,manager=?,script=?,signature=? WHERE id=?`);
  const remove = db.prepare('DELETE FROM projects WHERE id=?');
  const order = db.prepare('UPDATE projects SET position=? WHERE id=?');
  const categories = db.prepare('SELECT name, collapsed FROM project_groups ORDER BY position, name');
  const collapse = db.prepare('UPDATE project_groups SET collapsed=? WHERE name=?');
  const addGroup = db.prepare('INSERT OR IGNORE INTO project_groups VALUES (?, (SELECT coalesce(max(position), 0)+1 FROM project_groups), ?)');
  const move = db.prepare('UPDATE projects SET category=?, position=? WHERE id=? AND parent IS NULL');
  function groups(): ProjectGroup[] {
    const rows = list.all().filter(row => row.parent === null);
    return [...categories.all(), { name: '', collapsed: 0 }].map(row => ({
      name: String(row.name), collapsed: !!row.collapsed,
      ids: rows.filter(p => p.category === row.name).map(p => Number(p.id)),
    }));
  }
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
    groups, focusOrder,
    orderFocus(before: number[], ids: number[]) {
      const members = new Set(ids);
      if (members.size !== ids.length || before.length !== ids.length ||
        !before.every(id => members.has(id)) || focusOrder().join() !== before.join()) return false;
      transaction(() => ids.forEach((id, index) => rank.run(id, index)));
      return true;
    },
    focus(id: number, enabled: boolean) { (enabled ? focus : unfocus).run(id); },
    organize(before: ProjectGroup[], next: ProjectGroup[]) {
      const current = groups();
      if (!sameGroupOrder(current, before) || current.some((g, i) => g.collapsed !== before[i]?.collapsed)) return false;
      if (sameGroupOrder(current, next)) {
        if (next.at(-1)?.collapsed) return false;
        transaction(() => {
          next.forEach((g, i) => {
            if (g.collapsed !== current[i]?.collapsed) collapse.run(Number(g.collapsed), g.name);
          });
        });
        return true;
      }
      const ids = (items: ProjectGroup[]) => items.flatMap(g => g.ids).sort((a, b) => a - b).join();
      if (ids(current) !== ids(next) || new Set(next.map(g => g.name)).size !== next.length ||
        next.at(-1)?.name !== '' || next.at(-1)?.collapsed ||
        next.some(g => g.name.trim() !== g.name || /[\x00-\x1f]/.test(g.name))) return false;
      transaction(() => {
        db.exec('DELETE FROM project_groups');
        let position = 0;
        for (const g of next) {
          if (g.name) addGroup.run(g.name, Number(g.collapsed));
          for (const id of g.ids) move.run(g.name, position++, id);
        }
      });
      return true;
    },
    entries: () => list.all() as unknown as Entry[],
    add(entries: Omit<Entry, 'id' | 'category'>[], group = '') {
      transaction(() => {
        if (group) addGroup.run(group, 0);
        for (const e of entries) insert.run(e.path, e.identity, e.parent, e.name, group, e.port, e.manager, e.script, e.signature);
      });
    },
    save(e: Entry) {
      transaction(() => {
        if (e.category) addGroup.run(e.category, 0);
        (e.mainReminder ? enableReminder : disableReminder).run(e.id);
        update.run(e.name, e.category, e.port, e.manager, e.script, e.signature, e.id);
      });
    },
    remove(id: number) { remove.run(id); },
    reorder(ids: number[]) {
      transaction(() => ids.forEach((id, index) => order.run(index, id)));
    },
  };
}

export type ProjectStore = ReturnType<typeof projectStore>;
