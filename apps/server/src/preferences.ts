import { DatabaseSync } from 'node:sqlite';
import type { Preferences, PreferenceChange } from '@twist/types';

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
    } else if (version !== 1) {
      throw new Error('This database requires a newer version of Twist Dev.');
    }
    return preferenceStore(db);
  } catch (error) {
    db.close();
    throw error;
  }
}

function preferenceStore(db: DatabaseSync) {
  const read = db.prepare('SELECT theme, language FROM preferences WHERE id = 1');
  const theme = db.prepare('UPDATE preferences SET theme = ? WHERE id = 1');
  const language = db.prepare('UPDATE preferences SET language = ? WHERE id = 1');
  return {
    read: () => read.get() as unknown as Preferences,
    update(change: PreferenceChange) {
      if ('theme' in change) theme.run(change.theme);
      else language.run(change.language);
    },
    close: () => db.close(),
  };
}
