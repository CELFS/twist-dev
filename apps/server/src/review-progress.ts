import type { DatabaseSync } from 'node:sqlite';
import { reviewTargetMatches, reviewTargets } from '@twist/core';
import type { ReviewLink, ReviewPoint, ReviewSettings, ReviewTarget } from '@twist/types';
import { digest } from './directories.ts';
import type { Entry } from './project-store.ts';

export type ProgressRequest = { settings: number } & (
  { action: 'progress' } |
  { action: 'point'; key: string; revision: number } & (
    { checked: boolean } | { link: ReviewLink; itemRevision: number } | { unlink: ReviewLink }
  )
);

// Legacy configurations have no IDs below the page/site level. Only identical siblings
// need an occurrence number. Distinguish same-name sections by their unordered content.
function identities({ config, bindings }: ReviewSettings) {
  const pages = new Map(config.pages.map(page => [page.id, page.path]));
  const dirs = new Map(config.sites.map(site => [site.id, site.dir]));
  const versions = config.versions.map(version => {
    const checks = version.checks.map(item => {
      const sites = reviewTargets(config, item).sort();
      const base = digest([item.name, sites.map(id => [id, dirs.get(id), bindings[id]]),
        item.pages.slice().sort().map(id => [id, pages.get(id)])]);
      return { base, sites, item, signature: digest([base, item.points.slice().sort()]) };
    });
    const base = digest([version.name, version.note]);
    return { base, checks, signature: digest([base, checks.map(check => check.signature).sort()]) };
  });
  const counts = new Map<string, number>();
  function distinguish<T extends { base: string; signature: string }>(rows: T[]) {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const { base } of rows) {
      if (seen.has(base)) duplicates.add(base);
      seen.add(base);
    }
    return (row: T) => duplicates.has(row.base) ? row.signature : row.base;
  }
  const versionKey = distinguish(versions);
  return versions.map(version => {
    const checkKey = distinguish(version.checks);
    return version.checks.map(check => {
      const roots = check.sites.map(id => bindings[id]);
      const section = digest([versionKey(version), checkKey(check)]);
      return check.item.points.map(point => {
        const base = digest([section, point]);
        const occurrence = counts.get(base) ?? 0;
        counts.set(base, occurrence + 1);
        return { key: digest([base, occurrence]), roots };
      });
    });
  });
}

export function progressStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS review_progress (
    key TEXT PRIMARY KEY, revision INTEGER NOT NULL, checked INTEGER NOT NULL,
    links TEXT NOT NULL CHECK(json_valid(links))
  ) STRICT`);
  const read = db.prepare('SELECT * FROM review_progress WHERE key=?');
  const list = db.prepare('SELECT * FROM review_progress WHERE key IN (SELECT value FROM json_each(?))');
  const inspect = db.prepare('SELECT payload,revision FROM active_review_items WHERE scope=? AND version=? AND id=?');
  const current = db.prepare("SELECT json_extract(settings, '$.revision') AS revision FROM review WHERE id=1");
  const write = db.prepare(`INSERT INTO review_progress VALUES (?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET revision=excluded.revision,checked=excluded.checked,links=excluded.links`);
  function point(key: string, row?: ReturnType<typeof read.get>): ReviewPoint {
    return { key, revision: Number(row?.revision ?? 0), checked: !!row?.checked,
      links: row ? JSON.parse(String(row.links)) : [] };
  }
  let cached: { settings: ReviewSettings; rows: ReturnType<typeof identities> } | undefined;
  return (settings: ReviewSettings, entries: Entry[], data: ProgressRequest) => {
    if (settings.revision !== data.settings) return;
    if (cached?.settings !== settings) cached = { settings, rows: identities(settings) };
    const { rows } = cached;
    if (data.action === 'progress') {
      const keys = rows.flat(2).map(row => row.key);
      const saved = new Map(list.all(JSON.stringify(keys)).map(row => [String(row.key), row]));
      return rows.map(version => version.map(check => check.map(({ key }) => point(key, saved.get(key)))));
    }
    const target = rows.flat(2).find(row => row.key === data.key);
    if (!target) return;
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = point(data.key, read.get(data.key));
      if (value.revision !== data.revision || current.get()?.revision !== data.settings) return;
      if ('checked' in data) value.checked = data.checked;
      else {
        const link = 'link' in data ? data.link : data.unlink;
        const { project, scope, version, id } = link;
        const index = value.links.findIndex(i => i.project === project && i.scope === scope && i.version === version && i.id === id);
        if ('link' in data) {
          const entry = entries.find(p => p.id === project);
          const row = inspect.get(scope, version, id);
          if (!entry || !target.roots.includes(entry.parent ?? project) || index >= 0 || row?.revision !== data.itemRevision) return;
          const info: ReviewTarget | undefined = JSON.parse(String(row.payload)).pageInfo;
          if (info ? info.project !== project || !reviewTargetMatches(settings, scope, info, entry.parent)
            : scope !== 'project:' + project) return;
          value.links.push(link);
        } else {
          if (index < 0) return;
          value.links.splice(index, 1);
        }
      }
      write.run(value.key, ++value.revision, Number(value.checked), JSON.stringify(value.links));
      db.exec('COMMIT');
      return value;
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  };
}
