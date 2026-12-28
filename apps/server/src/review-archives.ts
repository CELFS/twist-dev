import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { reviewTargetMatches, routes, validPreviewPath } from '@twist/core';
import type { ReviewArchive, ReviewFeedback, ReviewItem, ReviewRun, ReviewStatus, ReviewTarget } from '@twist/types';
import { mergePage, reviewRuns, type PageInput } from './review-pages.ts';
import type { openPreferences } from './preferences.ts';

const pages = ['projects', 'review', 'terminal', 'logs', 'tasks', 'files', 'git', 'search'];
const included = [
  ['0.1.10', 'checkLauncher', 'projects'],
  ['0.1.10', 'checkFrame', 'projects'],
  ['0.1.11', 'checkTabs', 'files'],
  ['0.1.11', 'checkPins', 'files'],
  ['0.1.11', 'checkHide', 'terminal'],
  ['0.1.11', 'checkSharedGit', 'git'],
  ['0.1.12', 'checkFinder', 'search'],
  ['0.1.12', 'checkText', 'search'],
  ['0.1.12', 'checkTracking', 'git'],
  ['0.1.13', 'checkGroupDrag', 'projects'],
  ['0.1.13', 'checkGroupOrder', 'projects'],
  ['0.1.13', 'checkToolbar', 'projects'],
  ['0.1.14', 'checkArchive', 'review'],
  ['0.1.14', 'checkImport', 'review'],
  ['0.1.14', 'checkSites', 'review'],
  ['0.1.14', 'checkQuick', 'projects'],
  ['0.1.15', 'checkInsets', 'files'],
  ['0.1.15', 'checkConsole', 'terminal'],
  ['0.1.15', 'checkLogs', 'logs'],
  ['0.1.15', 'checkGitProgress', 'git'],
  ['0.1.15', 'checkEditorStats', 'files'],
  ['0.1.15', 'checkProjectReview', 'projects'],
  ['0.1.15', 'checkMessage', 'git'],
  ['0.1.15', 'checkSettings', 'projects'],
  ['0.1.15', 'checkReorder', 'projects'],
  ['0.1.15', 'checkGroupHeader', 'projects'],
  ['0.1.15', 'checkHistoryScope', 'git'],
  ['0.1.16', 'checkSessions', 'terminal'],
  ['0.1.16', 'checkServicePty', 'terminal'],
  ['0.1.16', 'checkResume', 'terminal'],
  ['0.1.16', 'checkRightOrder', 'review'],
  ['0.1.16', 'checkServices', 'projects'],
  ['0.1.16', 'checkResize', 'projects'],
  ['0.1.16', 'checkReviewTree', 'review'],
  ['0.1.16', 'checkReviewProgress', 'review'],
  ['0.1.16', 'checkLocalBranch', 'git'],
  ['0.1.16', 'checkStatusSync', 'git'],
  ['0.1.16', 'checkStatusActivity', 'tasks'],
  ['0.1.16', 'checkBranchPicker', 'git'],
  ['0.1.17', 'checkHtmlPreview', 'files'],
  ['0.1.17', 'checkWorkspaceSwitch', 'projects'],
  ['0.1.17', 'checkWorkspaceTransfer', 'projects'],
  ['0.1.18', 'checkSearchScope', 'search'],
  ['0.1.18', 'checkSearchMatch', 'search'],
  ['0.1.18', 'checkReplacePreview', 'search'],
  ['0.1.19', 'checkGraphPages', 'git'],
  ['0.1.19', 'checkGraphMarks', 'git'],
  ['0.1.19', 'checkEditorFolds', 'files'],
  ['0.1.19', 'checkDiffSource', 'git'],
  ['0.1.19', 'checkProjectRows', 'projects'],
  ['0.1.20', 'checkFinderDrop', 'projects'],
  ['0.1.20', 'checkWindowLayout', 'review'],
  ['0.1.20', 'checkProjectMenu', 'projects'],
  ['0.1.20', 'checkServiceStop', 'terminal'],
  ['0.1.20', 'checkProjectFiles', 'projects'],
  ['0.1.20', 'checkToolUsage', 'projects'],
  ['0.1.21', 'checkFocus', 'review'],
  ['0.1.21', 'checkLinks', 'review'],
  ['0.1.21', 'checkRetest', 'review'],
  ['0.1.22', 'checkCapture', 'review'],
  ['0.1.22', 'checkRichCopy', 'review'],
  ['0.1.23', 'checkDaily', 'review'],
  ['0.1.23', 'checkReport', 'review'],
  ['0.1.24', 'checkTemplate', 'review'],
  ['0.1.24', 'checkRun', 'review'],
  ['0.1.25', 'checkPython', 'files'],
  ['0.1.25', 'checkLanguage', 'files'],
  ['0.1.26', 'checkUnstage', 'git'],
  ['0.1.26', 'checkRestoreChanges', 'git'],
  ['0.1.26', 'checkGroupChanges', 'projects'],
  ['0.1.27', 'checkEditorKeys', 'files'],
  ['0.1.27', 'checkEditSave', 'files'],
  ['0.1.27', 'checkMenuLanguage', 'projects'],
  ['0.1.27', 'checkHistoryDetails', 'git'],
  ['0.1.27', 'checkRepoActions', 'git'],
  ['0.1.27', 'checkGroupLocate', 'projects'],
  ['0.1.28', 'checkFileReveal', 'files'],
  ['0.1.29', 'checkHistorySource', 'git'],
  ['0.1.29', 'checkHistoryViews', 'git'],
  ['0.1.30', 'checkSafeQuit', 'terminal'],
  ['0.1.30', 'checkSplitPanes', 'terminal'],
  ['0.1.30', 'checkSessionRemoval', 'terminal'],
  ['0.1.30', 'checkShellPrompt', 'terminal'],
  ['0.1.31', 'checkInputState', 'terminal'],
  ['0.1.31', 'checkViewerChanges', 'terminal'],
  ['0.1.31', 'checkProcessCleanup', 'terminal'],
  ['0.1.31', 'checkUpdateCancel', 'terminal'],
  ['0.1.32', 'checkServiceLaunch', 'projects'],
  ['0.1.32', 'checkQuitPaths', 'terminal'],
  ['0.1.32', 'checkBackgroundExit', 'terminal'],
  ['0.1.32', 'checkExitBlockers', 'terminal'],
  ['0.1.32', 'checkServiceDrain', 'logs'],
  ['0.1.32', 'checkSessionRail', 'terminal'],
  ['0.1.32', 'checkWindowFrame', 'git'],
  ['0.1.33', 'checkGraphTracks', 'git'],
  ['0.1.33', 'checkCloseLabels', 'files'],
  ['0.1.33', 'checkPickerCounts', 'git'],
  ['0.1.33', 'checkGraphFileViews', 'git'],
  ['0.1.33', 'checkGraphHeight', 'git'],
  ['0.1.33', 'checkGraphDialog', 'git'],
  ['0.1.33', 'checkMessageSize', 'git'],
  ['0.1.34', 'checkReviewBackfill', 'review'],
  ['0.1.34', 'checkLaunchTimeout', 'projects'],
  ['0.1.35', 'checkEditorCommands', 'files'],
  ['0.1.35', 'checkEditorLanguages', 'files'],
  ['0.1.35', 'checkEditorContext', 'files'],
  ['0.1.35', 'checkEditorDrafts', 'files'],
  ['0.1.36', 'checkGraphNavigation', 'git'],
  ['0.1.36', 'checkBranchComparison', 'git'],
  ['0.1.36', 'checkFileHistory', 'files'],
  ['0.1.36', 'checkDiffNavigation', 'git'],
  ['0.1.36', 'checkGitGuards', 'git'],
  ['0.1.37', 'checkLiveDirectory', 'terminal'],
  ['0.1.37', 'checkSplitRestore', 'terminal'],
  ['0.1.37', 'checkExitedScreen', 'terminal'],
  ['0.1.37', 'checkPaneInput', 'terminal'],
  ['0.1.37', 'checkSharedRemoval', 'terminal'],
  ['0.1.38', 'checkWorkspaceLayout', 'projects'],
  ['0.1.38', 'checkWorkspaceBindings', 'files'],
  ['0.1.38', 'checkWorkspaceGroups', 'projects'],
  ['0.1.38', 'checkWorkspaceHandoff', 'projects'],
  ['0.1.39', 'checkPageSamples', 'review'],
  ['0.1.39', 'checkReviewProofs', 'review'],
  ['0.1.39', 'checkReviewStates', 'review'],
] as const;

export function archiveStore(db: DatabaseSync) {
  let revision = 0;
  const insert = db.prepare('INSERT OR IGNORE INTO review_items(scope,version,id,payload,localized) VALUES (?,?,?,?,?)');
  const update = db.prepare(`UPDATE review_items SET payload=?, revision=revision+1
    WHERE scope=? AND version=? AND id=? AND localized=0 AND payload<>?`);
  const runs = reviewRuns(db);
  const list = db.prepare('SELECT scope,version FROM review_items UNION SELECT scope,version FROM review_runs');
  const existing = db.prepare('SELECT payload FROM review_items WHERE scope=? AND version=? AND id=?');
  // Keep manual feedback separate from the replaceable recommendation payload.
  db.exec(`CREATE TABLE IF NOT EXISTS review_feedback (
    scope TEXT NOT NULL, version TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(scope,version,id,revision)
  ) STRICT`);
  const read = db.prepare(`SELECT i.*, (SELECT f.payload FROM review_feedback f
    WHERE f.scope=i.scope AND f.version=i.version AND f.id=i.id ORDER BY f.revision DESC LIMIT 1) AS feedback
    FROM review_items i WHERE i.scope=? AND i.version=? ORDER BY i.rowid`);
  const trail = db.prepare('SELECT payload FROM review_feedback WHERE scope=? AND version=? AND id=? ORDER BY revision DESC LIMIT ?');
  const record = db.prepare('INSERT INTO review_feedback VALUES (?,?,?,?,?)');
  const mark = db.prepare(`UPDATE review_items SET passed=?, revision=revision+1
    WHERE scope=? AND version=? AND id=? AND revision=?`);
  function history(scope: string, version: string, id: string, count = 50): ReviewFeedback[] {
    return trail.all(scope, version, id, count).map(row => JSON.parse(String(row.payload)));
  }
  function save(scope: string, version: string, id: string, current: number, passed: boolean, feedback?: ReviewFeedback) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const changed = !!mark.run(Number(passed), scope, version, id, current).changes;
      if (changed && feedback) record.run(scope, version, id, current + 1, JSON.stringify(feedback));
      db.exec('COMMIT');
      if (changed) revision++;
      return changed;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  for (const [version, id, page] of included) {
    insert.run('app', version, id, JSON.stringify({
      id, page, title: id, note: id + 'Note', steps: id + 'Steps', expected: id + 'Expected',
    }), 1);
  }
  return {
    revision: () => revision,
    runRevision: runs.revision,
    generate(scope: string, version: string, items: PageInput[], run: ReviewRun, expected: number) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (run.proofs.some(p => p.result === 'passed' && (!p.location.trim() || !p.evidence.trim()))) {
          throw new Error('invalidReview');
        }
        runs.save(scope, version, run, expected);
        const changed = new Set<string>();
        for (const input of items) {
          const { id } = mergePage(run, input);
          const row = existing.get(scope, version, id);
          const item = mergePage(run, input, row && JSON.parse(String(row.payload)));
          const payload = JSON.stringify(item);
          if (Buffer.byteLength(payload) > 128 * 1024) throw new Error('invalidReview');
          if (insert.run(scope, version, id, payload, 0).changes ||
            update.run(payload, scope, version, id, payload).changes) changed.add(id);
        }
        db.exec('COMMIT');
        revision++;
        return changed.size;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    list: () => list.all() as unknown as Pick<ReviewArchive, 'scope' | 'version'>[],
    read(scope: string, version: string): ReviewArchive {
      return { scope, version, runs: runs.read(scope, version), summary: scope === 'app' && included.some(([v]) => v === version)
        ? 'releaseSummary' + version.split('.').at(-1) : undefined, items: read.all(scope, version).map(row => {
          const feedback: ReviewFeedback | undefined = row.feedback ? JSON.parse(String(row.feedback)) : undefined;
          const status: ReviewStatus = row.passed ? 'passed' : feedback && feedback.status !== 'open' ? 'processing' : 'open';
          return { ...JSON.parse(String(row.payload)), feedback, status,
            localized: !!row.localized, passed: !!row.passed, revision: Number(row.revision) };
        }) };
    },
    mark(scope: string, version: string, id: string, current: number, result: boolean | ReviewStatus) {
      const previous = history(scope, version, id, 1)[0];
      const status = typeof result === 'boolean' ? result ? 'passed' : 'open' : result;
      return save(scope, version, id, current, status === 'passed', {
        commits: [], repro: '', actual: '', ...previous, status,
      });
    },
    history,
    feedback(scope: string, version: string, id: string, current: number, value: ReviewFeedback) {
      if (value.status === 'rework' && (!value.actual.trim() || !value.repro.trim())) return false;
      return save(scope, version, id, current, value.status === 'passed', value);
    },
    import(scope: string, version: string, items: ReviewItem[]) {
      if (!items.length || new Set(items.map(i => i.id)).size !== items.length ||
        items.some(i => !i.title.trim() || !i.note.trim() || !i.steps.trim() || !i.expected.trim() ||
          (scope === 'app' ? !pages.includes(i.page) || included.some(([, id]) => id === i.id) : !validPreviewPath(i.page)))) {
        throw new Error('invalidReview');
      }
      db.exec('BEGIN IMMEDIATE');
      let changed = 0;
      try {
        // Imports can refine recommendations, never the human verdict.
        for (const { id, title, note, page, steps, expected } of items) {
          const row = existing.get(scope, version, id);
          if (row && JSON.parse(String(row.payload)).pageInfo) throw new Error('invalidReview');
          const data = JSON.stringify({ id, title, note, page, steps, expected });
          changed += Number(insert.run(scope, version, id, data, 0).changes ||
            update.run(data, scope, version, id, data).changes);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      if (changed) revision++;
      return changed;
    },
  };
}

type Request = { action: 'list' } | ({ scope: string; version: string } & (
  { action: 'feedback'; id: string; revision: number; value: ReviewFeedback } |
  { action: 'trail'; id: string } |
  { action: 'status'; id: string; revision: number; status: ReviewStatus } |
  { action: 'prepare'; target: ReviewTarget; identity: string; tree: string } |
  { action: 'generate'; run: ReviewRun; identity: string; tree: string; revision: number; items: PageInput[] } |
  { action: 'read' } | { action: 'import'; items: ReviewItem[] } |
  { action: 'mark'; id: string; revision: number; passed: boolean }
));

export function archiveRoutes(app: FastifyInstance, storage: () => ReturnType<typeof openPreferences>, broadcast: () => void, checkout?: string) {
  const text = { type: 'string', minLength: 1, maxLength: 4096 };
  const id = { type: 'string', pattern: '^[a-zA-Z0-9._-]{1,96}$' };
  const fields = (properties: Record<string, unknown>) =>
    ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
  const key = { scope: text, version: { type: 'string', pattern: '^[0-9]+[.][0-9]+[.][0-9]+$', maxLength: 40 } };
  const optional = { type: 'string', maxLength: 4096 };
  const target = { project: { type: 'integer', minimum: 1 }, site: optional, language: optional };
  const proof = fields({ category: { enum: ['upload', 'reference', 'hash', 'typecheck', 'build'] },
    result: { enum: ['passed', 'failed', 'unknown', 'skipped'] }, location: optional, evidence: optional,
    at: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } });
  app.post<{ Body: Request }>(routes.archives, {
    bodyLimit: 512 * 1024,
    schema: { body: { oneOf: [
      fields({ action: { const: 'list' } }),
      fields({ action: { const: 'read' }, ...key }),
      fields({ action: { const: 'trail' }, ...key, id }),
      fields({ action: { const: 'status' }, ...key, id, revision: { type: 'integer', minimum: 1 },
        status: { enum: ['open', 'processing', 'passed'] } }),
      fields({ action: { const: 'prepare' }, ...key, identity: text, tree: optional, target: fields(target) }),
      fields({ action: { const: 'generate' }, ...key, identity: text, tree: optional, revision: { type: 'integer', minimum: 0 },
        run: fields({ ...target, commit: { type: 'string', pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})?$' },
          gaps: { type: 'array', maxItems: 200, items: text },
          proofs: { type: 'array', maxItems: 500, items: proof } }),
        items: { type: 'array', maxItems: 200, items: fields({ title: text, page: text, template: optional, risk: optional,
          note: optional, steps: optional, expected: optional, sources: { type: 'array', minItems: 1, maxItems: 100, items: text } }) } }),
      fields({ action: { const: 'feedback' }, ...key, id, revision: { type: 'integer', minimum: 1 },
        value: fields({
          commits: { type: 'array', maxItems: 40, uniqueItems: true, items: { type: 'string', pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' } },
          status: { enum: ['open', 'processing', 'rework', 'retest', 'passed'] },
          actual: { type: 'string', maxLength: 4096 }, repro: { type: 'string', maxLength: 4096 },
        }) }),
      fields({ action: { const: 'mark' }, ...key, id, passed: { type: 'boolean' }, revision: { type: 'integer', minimum: 1 } }),
      fields({ action: { const: 'import' }, ...key, items: { type: 'array', minItems: 1, maxItems: 100,
        items: fields({ id, title: text, page: text, note: text, steps: text, expected: text }) } }),
    ] } },
  }, async (request, reply) => {
    const data = request.body;
    if (!request.headers.origin || request.headers['x-twist-dev'] !== '1' ||
      (['import', 'prepare', 'generate'].includes(data.action) && (request.headers['x-twist-import'] !== '1' || request.headers['sec-fetch-site']))) {
      return reply.code(403).send();
    }
    const store = storage();
    const { archives } = store;
    const entries = store.projects.entries();
    const appProject = checkout && entries.find(p => !p.parent && p.identity === checkout)?.id;
    const scopes = [
      { scope: 'app', name: 'Twist Dev' },
      ...entries.map(p => ({ scope: 'project:' + p.id, name: p.name })),
      ...store.review().config.groups.map(g => ({ scope: 'group:' + g.id, name: g.name })),
    ];
    if (data.action === 'list') return {
      scopes, appProject, archives: archives.list(), previewVersions: [],
    };
    const { scope, version } = data;
    if (data.action === 'read') return archives.read(scope, version);
    if (data.action === 'trail') return archives.history(scope, version, data.id);
    if (data.action === 'feedback') {
      if (!archives.feedback(scope, version, data.id, data.revision, data.value)) return reply.code(409).send();
      broadcast();
      return { revision: data.revision + 1 };
    }
    if (data.action === 'status') {
      if (!archives.mark(scope, version, data.id, data.revision, data.status)) return reply.code(409).send();
      broadcast();
      return { status: data.status };
    }
    if (data.action === 'mark') {
      if (!archives.mark(scope, version, data.id, data.revision, data.passed)) return reply.code(409).send();
      broadcast();
      return { passed: data.passed };
    }
    if (!scopes.some(item => item.scope === scope)) return reply.code(400).send();
    if (data.action === 'prepare' || data.action === 'generate') {
      const target = data.action === 'prepare' ? data.target : data.run;
      const entry = entries.find(p => p.id === target.project &&
        p.identity === (p.parent ? data.identity + '/' + data.tree : data.identity));
      if (!entry || !reviewTargetMatches(store.review(), scope, target, entry.parent)) {
        return reply.code(400).send();
      }
      if (data.action === 'prepare') return {
        revision: archives.runRevision(scope, version, target), manager: entry.manager, signature: entry.signature,
      };
      try {
        const changed = archives.generate(scope, version, data.items, data.run, data.revision);
        broadcast();
        return { scope, version, changed };
      } catch (error) {
        return reply.code(error instanceof Error && error.message === 'reviewChanged' ? 409 : 400).send();
      }
    }
    try {
      const changed = archives.import(scope, version, data.items);
      if (changed) broadcast();
      return { scope, version, changed };
    } catch { return reply.code(400).send(); }
  });
}
