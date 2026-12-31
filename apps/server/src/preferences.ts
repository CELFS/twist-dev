import { DatabaseSync } from 'node:sqlite';
import { defaultLayout, emptyReview } from '@twist/core';
import type { Preferences, PreferenceChange, ReviewSettings, TerminalConfirmation } from '@twist/types';
import { notebook } from './notebook.ts';
import { archiveStore } from './review-archives.ts';
import { migrateProjects, projectStore } from './project-store.ts';

export function openPreferences(filename: string) {
  const db = new DatabaseSync(filename, { timeout: 3000 });
  try {
    const version = db.prepare('PRAGMA user_version').get()?.user_version;
    if (version === 0) {
      // Unversioned databases may already contain the user's preferences.
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS preferences (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          theme TEXT NOT NULL CHECK (theme IN ('dark', 'light', 'system')),
          language TEXT NOT NULL CHECK (language IN ('en', 'zh'))
        ) STRICT;
        INSERT OR IGNORE INTO preferences VALUES (1, 'dark', 'en');
        PRAGMA user_version = 1;
        COMMIT;
      `);
    }
    if (version === 0 || version === 1) {
      db.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE preferences ADD COLUMN layout TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(layout));
        PRAGMA user_version = 2;
        COMMIT;
      `);
    }
    if (version === 0 || version === 1 || version === 2) {
      migrateProjects(db);
    }
    if (version === 0 || version === 1 || version === 2 || version === 3) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE terminal_directory (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          path TEXT NOT NULL,
          identity TEXT NOT NULL
        ) STRICT;
        PRAGMA user_version = 4;
        COMMIT;
      `);
    }
    if (typeof version === 'number' && version >= 0 && version <= 4) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE review (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          settings TEXT NOT NULL CHECK (json_valid(settings))
        ) STRICT;
        PRAGMA user_version = 5;
        COMMIT;
      `);
    }
    if (typeof version === 'number' && version >= 0 && version <= 5) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE project_groups (name TEXT PRIMARY KEY, position INTEGER NOT NULL, collapsed INTEGER NOT NULL) STRICT;
        INSERT INTO project_groups SELECT category, min(position), 0 FROM projects
          WHERE parent IS NULL AND category <> '' GROUP BY category;
        PRAGMA user_version = 6;
        COMMIT;
      `);
    }
    if (typeof version === 'number' && version >= 0 && version <= 6) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE review_items (
          scope TEXT NOT NULL, version TEXT NOT NULL, id TEXT NOT NULL,
          payload TEXT NOT NULL CHECK(json_valid(payload)),
          localized INTEGER NOT NULL DEFAULT 0, passed INTEGER NOT NULL DEFAULT 0,
          revision INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(scope, version, id)
        ) STRICT;
        PRAGMA user_version = 7;
        COMMIT;
      `);
    } else if (version !== 7) {
      throw new Error('This database requires a newer version of Twist Dev.');
    }
    return { ...preferenceStore(db), projects: projectStore(db), archives: archiveStore(db), notes: notebook(db) };
  } catch (error) {
    db.close();
    throw error;
  }
}

function preferenceStore(db: DatabaseSync) {
  if (!db.prepare('PRAGMA table_info(preferences)').all().some(row => row.name === 'clock')) {
    db.exec("ALTER TABLE preferences ADD COLUMN clock TEXT NOT NULL DEFAULT 'always' CHECK(clock IN ('off','fullscreen','always'))");
  }
  if (!db.prepare('PRAGMA table_info(preferences)').all().some(row => row.name === 'checkout_new_branch')) {
    db.exec('ALTER TABLE preferences ADD COLUMN checkout_new_branch INTEGER NOT NULL DEFAULT 0 CHECK(checkout_new_branch IN (0,1))');
  }
  const checkout = db.prepare('UPDATE preferences SET checkout_new_branch = ? WHERE id = 1');
  if (!db.prepare('PRAGMA table_info(preferences)').all().some(row => row.name === 'change_path_tree')) {
    db.exec('ALTER TABLE preferences ADD COLUMN change_path_tree INTEGER NOT NULL DEFAULT 0 CHECK(change_path_tree IN (0,1))');
  }
  const changePathTree = db.prepare('UPDATE preferences SET change_path_tree = ? WHERE id = 1');
  if (!db.prepare('PRAGMA table_info(preferences)').all().some(row => row.name === 'auto_save')) {
    db.exec('ALTER TABLE preferences ADD COLUMN auto_save INTEGER NOT NULL DEFAULT 0 CHECK(auto_save IN (0,1))');
  }
  if (!db.prepare('PRAGMA table_info(preferences)').all().some(row => row.name === 'restore_terminals')) {
    db.exec('ALTER TABLE preferences ADD COLUMN restore_terminals INTEGER NOT NULL DEFAULT 1 CHECK(restore_terminals IN (0,1))');
  }
  db.exec('CREATE TABLE IF NOT EXISTS terminal_resume (id INTEGER PRIMARY KEY CHECK(id = 1), data TEXT NOT NULL) STRICT');
  const restore = db.prepare('UPDATE preferences SET restore_terminals = ? WHERE id = 1');
  const clearResume = db.prepare('DELETE FROM terminal_resume');
  const autoSave = db.prepare('UPDATE preferences SET auto_save = ? WHERE id = 1');
  db.exec("CREATE TABLE IF NOT EXISTS skipped_confirmations (kind TEXT PRIMARY KEY CHECK(kind IN ('idleShell','serviceTerminal'))) STRICT");
  const skipped = db.prepare('SELECT kind FROM skipped_confirmations');
  const remember = db.prepare('INSERT OR IGNORE INTO skipped_confirmations VALUES (?)');
  const reset = db.prepare('DELETE FROM skipped_confirmations');
  const saved = db.prepare('SELECT settings FROM review WHERE id = 1').get();
  let review: ReviewSettings = saved ? JSON.parse(String(saved.settings)) : emptyReview;
  const writeReview = db.prepare('INSERT OR REPLACE INTO review VALUES (1, ?)');
  const read = db.prepare('SELECT theme, language, clock, layout, checkout_new_branch AS checkoutNewBranch, change_path_tree AS changePathTree, auto_save AS autoSave, restore_terminals AS restoreTerminals FROM preferences WHERE id = 1');
  const directory = db.prepare('SELECT path, identity FROM terminal_directory WHERE id = 1');
  const setDirectory = db.prepare('INSERT OR REPLACE INTO terminal_directory VALUES (1, ?, ?)');
  const resetDirectory = db.prepare('DELETE FROM terminal_directory');
  const theme = db.prepare('UPDATE preferences SET theme = ? WHERE id = 1');
  const language = db.prepare('UPDATE preferences SET language = ? WHERE id = 1');
  const clock = db.prepare('UPDATE preferences SET clock = ? WHERE id = 1');
  // Merge just the fields changed in this window, preserving concurrent panel edits.
  const layout = db.prepare('UPDATE preferences SET layout = json_patch(layout, ?) WHERE id = 1');
  return {
    review: () => review,
    saveReview(value: ReviewSettings) {
      writeReview.run(JSON.stringify(value));
      review = value;
    },
    saveTerminals(entries: import('./terminals.ts').SavedTerminal[]) {
      if (entries.length && read.get()?.restoreTerminals) {
        db.prepare('INSERT OR REPLACE INTO terminal_resume VALUES (1, ?)').run(JSON.stringify(entries));
      } else clearResume.run();
    },
    takeTerminals(): import('./terminals.ts').SavedTerminal[] {
      const row = db.prepare('DELETE FROM terminal_resume RETURNING data').get();
      return row && read.get()?.restoreTerminals ? JSON.parse(String(row.data)) : [];
    },
    terminalDirectory() {
      return directory.get() as { path: string; identity: string } | undefined;
    },
    setTerminalDirectory(folder?: { path: string; identity: string }) {
      if (folder) setDirectory.run(folder.path, folder.identity);
      else resetDirectory.run();
    },
    remember(kind: TerminalConfirmation) { remember.run(kind); },
    read(): Preferences {
      const row = read.get() as { theme: Preferences['theme']; language: Preferences['language']; clock: Preferences['clock']; layout: string; checkoutNewBranch: number; changePathTree: number; autoSave: number; restoreTerminals: number };
      const skippedConfirmations = skipped.all().map(entry => entry.kind as TerminalConfirmation);
      return { ...row, checkoutNewBranch: !!row.checkoutNewBranch, changePathTree: !!row.changePathTree, autoSave: !!row.autoSave, restoreTerminals: !!row.restoreTerminals, skippedConfirmations, layout: { ...defaultLayout, ...JSON.parse(row.layout) } };
    },
    update(change: PreferenceChange) {
      if ('theme' in change) theme.run(change.theme);
      else if ('restoreTerminals' in change) {
        restore.run(Number(change.restoreTerminals));
        if (!change.restoreTerminals) clearResume.run();
      }
      else if ('checkoutNewBranch' in change) checkout.run(Number(change.checkoutNewBranch));
      else if ('changePathTree' in change) changePathTree.run(Number(change.changePathTree));
      else if ('autoSave' in change) autoSave.run(Number(change.autoSave));
      else if ('language' in change) language.run(change.language);
      else if ('clock' in change) clock.run(change.clock);
      else if ('resetConfirmations' in change) reset.run();
      else layout.run(JSON.stringify(change.layout));
    },
    close: () => db.close(),
  };
}
