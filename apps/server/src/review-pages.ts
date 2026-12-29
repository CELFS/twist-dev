import type { DatabaseSync } from 'node:sqlite';
import { validPreviewPath } from '@twist/core';
import type { ReviewItem, ReviewPage, ReviewRun, ReviewTarget } from '@twist/types';
import { digest } from './directories.ts';

export interface PageInput extends Omit<ReviewItem, 'id'> {
  risk: string;
  template: string;
  sources: string[];
}

// The first sample remains the landing page even when a later import covers only a sibling.
export function mergePage(target: ReviewTarget, input: PageInput, previous?: ReviewItem & { pageInfo?: ReviewPage }) {
  const { page, risk, template, sources } = input;
  if (!validPreviewPath(page) || !input.title.trim() || !sources.length || previous && !previous.pageInfo) {
    throw new Error('invalidReview');
  }
  const { project, site, language } = target;
  const id = 'page-' + digest([project, site, language, template ? ['template', template] : ['page', page], risk]);
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
  const combine = (key: 'note' | 'steps' | 'expected') =>
    unique([previous?.[key] ?? '', input[key]].flatMap(value => value.split('\n'))).join('\n');
  const pageInfo = { project, site, language, template, risk,
    sources: unique([...(previous?.pageInfo?.sources ?? []), ...sources]),
    samples: unique([...(previous?.pageInfo?.samples ?? []), page]) };
  return { id, title: previous?.title ?? input.title, page: previous?.page ?? page,
    note: combine('note'), steps: combine('steps'), expected: combine('expected'), pageInfo,
    groupPath: input.groupPath ?? previous?.groupPath };
}

export function reviewRuns(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS review_runs (
    scope TEXT NOT NULL, version TEXT NOT NULL, target TEXT NOT NULL, revision INTEGER NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(scope, version, target)
  ) STRICT`);
  const read = db.prepare('SELECT payload FROM review_runs WHERE scope=? AND version=? ORDER BY rowid');
  const current = db.prepare('SELECT revision FROM review_runs WHERE scope=? AND version=? AND target=?');
  const save = db.prepare(`INSERT INTO review_runs VALUES (?,?,?,?,?)
    ON CONFLICT(scope, version, target) DO UPDATE SET revision=excluded.revision, payload=excluded.payload`);
  const key = ({ project, site, language }: ReviewTarget) => JSON.stringify([project, site, language]);
  function revision(scope: string, version: string, target: ReviewTarget) {
    return Number(current.get(scope, version, key(target))?.revision ?? 0);
  }
  return {
    revision,
    read: (scope: string, version: string): ReviewRun[] =>
      read.all(scope, version).map(row => JSON.parse(String(row.payload))),
    save(scope: string, version: string, run: ReviewRun, expected: number) {
      if (revision(scope, version, run) !== expected) throw new Error('reviewChanged');
      save.run(scope, version, key(run), expected + 1, JSON.stringify(run));
    },
  };
}
