import { DatabaseSync } from 'node:sqlite';
import type { Preferences, PreferenceChange } from '@twist/types';

export function openPreferences(filename: string) {
  const db = new DatabaseSync(filename);
  db.exec(`
    CREATE TABLE IF NOT EXISTS preferences (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      theme TEXT NOT NULL CHECK (theme IN ('dark', 'light', 'system')),
      language TEXT NOT NULL CHECK (language IN ('en', 'zh'))
    ) STRICT;
    INSERT OR IGNORE INTO preferences VALUES (1, 'dark', 'en');
  `);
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
