import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { reviewTargetMatches, routes, validPreviewPath } from '@twist/core';
import type { ReviewArchive, ReviewFeedback, ReviewItem, ReviewRound, ReviewRun, ReviewStatus, ReviewTarget } from '@twist/types';
import { ChecklistError, checklistStore, reviewStatus, type ChecklistRequest } from './review-checklist.ts';
import { mergePage, reviewRuns, type PageInput } from './review-pages.ts';
import type { openPreferences } from './preferences.ts';
import type { Entry } from './project-store.ts';
import { progressStore, type ProgressRequest } from './review-progress.ts';
import { safePath, sensitive } from './git/changes.mjs';
import { git, identity, repository } from './directories.ts';

async function verifiedFix(entry: Entry, entries: Entry[], commit: string) {
  const key = await identity(entry.path);
  if (key !== entry.identity.split('/')[0]) return false;
  const parent = entries.find(row => row.id === entry.parent);
  if (entry.parent && (!parent || await identity(parent.path) !== parent.identity)) return false;
  const common = parent && (await repository(parent.path)).common;
  const tree = await repository(entry.path, common);
  if (parent && entry.identity !== key + '/' + tree.key) return false;
  const local = (...args: string[]) => git(entry.path, '--no-replace-objects', '-c', 'protocol.allow=never', ...args);
  // Worktrees share objects. Check the exact commit and its reachability from the target checkout.
  if ((await local('rev-parse', '--verify', commit + '^{commit}')).trim() !== commit) return false;
  const head = await local('rev-parse', '--verify', 'HEAD');
  await local('merge-base', '--is-ancestor', commit, head.trim());
  if (parent && await identity(parent.path) !== parent.identity) return false;
  return await identity(entry.path) === key && (await repository(entry.path, tree.common)).key === tree.key &&
    await local('rev-parse', '--verify', 'HEAD') === head;
}

const pages = ['projects', 'review', 'records', 'terminal', 'tasks', 'files', 'git', 'search'];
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
  ['0.1.40', 'checkReviewTask', 'review'],
  ['0.1.40', 'checkReviewRounds', 'review'],
  ['0.1.41', 'checkChecklistRows', 'review'],
  ['0.1.41', 'checkWorkspaceContinuity', 'git'],
  ['0.1.41', 'checkIdleSessions', 'terminal'],
  ['0.1.42', 'checkRecordDraft', 'records'],
  ['0.1.42', 'checkRecordHistory', 'records'],
  ['0.1.42', 'checkRecordExport', 'records'],
  ['0.1.42', 'checkReviewDots', 'review'],
  ['0.1.43', 'checkWorkbenchTabs', 'projects'],
  ['0.1.43', 'checkProjectPositions', 'files'],
  ['0.1.43', 'checkGraphReturn', 'git'],
  ['0.1.43', 'checkWorkbenchSwitch', 'terminal'],
  ['0.1.44', 'checkScriptColors', 'files'],
  ['0.1.44', 'checkEditorTheme', 'files'],
  ['0.1.44', 'checkDiffTheme', 'git'],
  ['0.1.45', 'checkEditingBasics', 'files'],
  ['0.1.45', 'checkColumnEditing', 'files'],
  ['0.1.45', 'checkFindAndJump', 'files'],
  ['0.1.45', 'checkInputRecovery', 'files'],
  ['0.1.46', 'checkGraphRelations', 'git'],
  ['0.1.46', 'checkGraphUpstreams', 'git'],
  ['0.1.46', 'checkGraphRanges', 'git'],
  ['0.1.47', 'checkBranchRoutes', 'git'],
  ['0.1.47', 'checkGraphPair', 'git'],
  ['0.1.47', 'checkGraphFind', 'git'],
  ['0.1.47', 'checkDailyChanges', 'git'],
  ['0.1.48', 'checkTreeActions', 'files'],
  ['0.1.48', 'checkTreeProtection', 'files'],
  ['0.1.48', 'checkTreeSync', 'files'],
  ['0.1.48', 'checkTabRecovery', 'files'],
  ['0.1.49', 'checkRunOutput', 'tasks'],
  ['0.1.49', 'checkRunContext', 'logs'],
  ['0.1.49', 'checkSplitFocus', 'terminal'],
  ['0.1.49', 'checkRunProtection', 'terminal'],
  ['0.1.49', 'checkRunCleanup', 'projects'],
  ['0.1.50', 'checkMenuFocus', 'projects'],
  ['0.1.50', 'checkTabGestures', 'files'],
  ['0.1.50', 'checkPanelCancel', 'projects'],
  ['0.1.50', 'checkClientTiming', 'projects'],
  ['0.1.50', 'checkLargeWorkspace', 'git'],
  ['0.1.50', 'checkLargeCollections', 'review'],
  ['0.1.50', 'checkSessionCleanup', 'terminal'],
  ['0.1.51', 'checkGitDirections', 'git'],
  ['0.1.51', 'checkGitDestinations', 'git'],
  ['0.1.51', 'checkIndexScope', 'git'],
  ['0.1.51', 'checkUndoActions', 'git'],
  ['0.1.51', 'checkCheckoutSafety', 'git'],
  ['0.1.51', 'checkSidebarMotion', 'files'],
  ['0.1.51', 'checkChecklistMenu', 'review'],
  ['0.1.52', 'checkSharedPreferences', 'projects'],
  ['0.1.52', 'checkDesktopLinks', 'review'],
  ['0.1.52', 'checkTerminalPrompts', 'terminal'],
  ['0.1.52', 'checkProjectGroup', 'projects'],
  ['0.1.52', 'checkGroupScope', 'projects'],
  ['0.1.53', 'checkFolderPreview', 'projects'],
  ['0.1.53', 'checkScopedGit', 'git'],
  ['0.1.53', 'checkBatchGroups', 'projects'],
  ['0.1.54', 'checkContextPaths', 'files'],
  ['0.1.54', 'checkContextGit', 'git'],
  ['0.1.54', 'checkContextEditing', 'records'],
  ['0.1.54', 'checkContextTerminal', 'terminal'],
  ['0.1.54', 'checkContextLogs', 'logs'],
  ['0.1.55', 'checkShortcutPanel', 'projects'],
  ['0.1.55', 'checkShortcutScope', 'files'],
  ['0.1.55', 'checkShortcutInput', 'terminal'],
  ['0.1.56', 'checkChecklistReplace', 'review'],
  ['0.1.56', 'checkChecklistMerge', 'review'],
  ['0.1.56', 'checkChecklistRestore', 'review'],
  ['0.1.57', 'checkFocusView', 'projects'],
  ['0.1.57', 'checkSourceAuto', 'files'],
  ['0.1.57', 'checkPartialRow', 'git'],
  ['0.1.58', 'checkNoteScope', 'records'],
  ['0.1.58', 'checkNoteEditors', 'records'],
  ['0.1.58', 'checkNoteCode', 'records'],
  ['0.1.59', 'checkRestartTerminals', 'terminal'],
  ['0.1.59', 'checkRestartOwnership', 'projects'],
  ['0.1.59', 'checkRestartClients', 'files'],
  ['0.1.60', 'checkProjectTerminals', 'projects'],
  ['0.1.60', 'checkTerminalButton', 'projects'],
  ['0.1.60', 'checkReviewGroups', 'review'],
  ['0.1.60', 'checkReviewRegroup', 'review'],
  ['0.1.60', 'checkPromptColor', 'terminal'],
  ['0.1.60', 'checkFocusButton', 'projects'],
  ['0.1.60', 'checkReviewGroupState', 'review'],
  ['0.1.60', 'checkTerminalPanes', 'terminal'],
  ['0.1.60', 'checkReviewCopy', 'review'],
  ['0.1.60', 'checkProjectSidebar', 'projects'],
  ['0.1.60', 'checkDiffScroll', 'git'],
  ['0.1.60', 'checkPanelEdges', 'projects'],
  ['0.1.60', 'checkAddProjectPreview', 'projects'],
  ['0.1.60', 'checkTopbarLayout', 'projects'],
  ['0.1.60', 'checkNoteEntry', 'records'],
  ['0.1.60', 'checkTerminalScrollback', 'terminal'],
  ['0.1.60', 'checkNoteDisclosure', 'records'],
  ['0.1.61', 'checkGraphScope', 'git'],
  ['0.1.61', 'checkGraphColumns', 'git'],
  ['0.1.61', 'checkGraphJump', 'git'],
  ['0.1.61', 'checkGraphActions', 'git'],
  ['0.1.62', 'checkTerminalResume', 'terminal'],
  ['0.1.62', 'checkTerminalGroups', 'terminal'],
  ['0.1.62', 'checkRunTerminal', 'projects'],
  ['0.1.62', 'checkProjectCopy', 'projects'],
  ['0.1.63', 'checkUsageTree', 'projects'],
  ['0.1.64', 'checkWindows', 'projects'],
  ['0.1.65', 'checkProjectRow', 'projects'],
  ['0.1.66', 'checkIdleUsage', 'projects'],
  ['0.1.67', 'checkViewContinuity', 'search'],
  ['0.1.68', 'checkGitReading', 'git'],
  ['0.1.69', 'checkReviewNavigation', 'review'],
  ['0.1.69', 'checkFocusOrder', 'projects'],
  ['0.1.69', 'checkBranchStart', 'git'],
  ['0.1.69', 'checkGraphSwitch', 'git'],
  ['0.1.69', 'checkClipboardActions', 'git'],
  ['0.1.69', 'checkGraphPreview', 'git'],
  ['0.1.69', 'checkGraphLabels', 'git'],
  ['0.1.69', 'checkReviewVersionCopy', 'review'],
  ['0.1.69', 'checkHistoryTabs', 'git'],
  ['0.1.69', 'checkCandidateFolder', 'projects'],
  ['0.1.69', 'checkTerminalClearSwitch', 'terminal'],
  ['0.1.69', 'checkNoteUndo', 'records'],
  ['0.1.69', 'checkNoteImageMenu', 'records'],
  ['0.1.69', 'checkNoteImagePreview', 'records'],
  ['0.1.69', 'checkNoteControls', 'records'],
  ['0.1.69', 'checkBranchPublication', 'git'],
  ['0.1.69', 'checkFileTabSwitch', 'git'],
  ['0.1.70', 'checkSearchGroups', 'search'],
  ['0.1.70', 'checkSearchPages', 'search'],
  ['0.1.70', 'checkSearchTab', 'search'],
  ['0.1.71', 'checkMarkdownView', 'files'],
  ['0.1.71', 'checkMarkdownAssets', 'files'],
  ['0.1.71', 'checkProjectAccess', 'projects'],
  ['0.1.71', 'checkStatusClock', 'projects'],
  ['0.1.72', 'checkDefinitionLinks', 'files'],
  ['0.1.72', 'checkDefinitionChain', 'files'],
  ['0.1.72', 'checkDefinitionHistory', 'files'],
  ['0.1.73', 'checkLineBlame', 'files'],
  ['0.1.73', 'checkLineDraft', 'files'],
  ['0.1.73', 'checkLineSwitch', 'git'],
  ['0.1.74', 'checkScriptSyntax', 'files'],
  ['0.1.74', 'checkScriptTypes', 'files'],
  ['0.1.74', 'checkProjectLint', 'files'],
  ['0.1.74', 'checkDependencyTypes', 'files'],
  ['0.1.75', 'checkGitHubPublish', 'git'],
  ['0.1.75', 'checkGitHubGuard', 'git'],
  ['0.1.75', 'checkDiffBlame', 'git'],
  ['0.1.75', 'checkLineDetails', 'files'],
  ['0.1.75', 'checkWrappedTerminalClear', 'terminal'],
  ['0.1.75', 'checkTerminalLinks', 'terminal'],
  ['0.1.75', 'checkTerminalPaths', 'terminal'],
  ['0.1.76', 'checkUpdateCard', 'projects'],
  ['0.1.76', 'checkStableRelease', 'projects'],
  ['0.1.76', 'checkStableRestart', 'projects'],
  ['0.1.77', 'checkTerminalCandidates', 'terminal'],
  ['0.1.77', 'checkTerminalDrop', 'terminal'],
  ['0.1.77', 'checkTerminalCommands', 'terminal'],
  ['0.1.77', 'checkTerminalFolding', 'terminal'],
  ['0.1.78', 'checkConflictEditor', 'git'],
  ['0.1.78', 'checkRebaseControls', 'git'],
  ['0.1.78', 'checkGitOverview', 'projects'],
  ['0.1.79', 'checkProjectProblems', 'files'],
  ['0.1.79', 'checkScriptRefresh', 'files'],
  ['0.1.79', 'checkReferences', 'files'],
  ['0.1.80', 'checkBatchProgress', 'review'],
  ['0.1.80', 'checkReviewLocation', 'review'],
  ['0.1.80', 'checkQuickRetest', 'review'],
  ['0.1.81', 'checkSavedLayouts', 'projects'],
  ['0.1.81', 'checkProjectResume', 'files'],
  ['0.1.81', 'checkWindowResume', 'terminal'],
  ['0.1.82', 'checkBackgroundCounts', 'git'],
  ['0.1.82', 'checkProjectResources', 'projects'],
  ['0.1.82', 'checkAboutMenu', 'projects'],
  ['0.1.82', 'checkGraphBranchMenu', 'git'],
  ['0.1.82', 'checkLocalBranchEdits', 'git'],
  ['0.1.82', 'checkGraphFastForward', 'git'],
  ['0.1.82', 'checkGraphSubjectCopy', 'git'],
  ['0.1.82', 'checkChangePathView', 'git'],
  ['0.1.82', 'checkTerminalEraseInput', 'terminal'],
  ['0.1.82', 'checkGitDialogs', 'git'],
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
  const checklist = checklistStore(db, (scope, item) => scope === 'app'
    ? pages.includes(item.page) && !included.some(([, id]) => id === item.id) : validPreviewPath(item.page));
  const read = db.prepare(`SELECT i.*, (SELECT json_remove(f.payload, '$.event') FROM review_feedback f
    WHERE f.scope=i.scope AND f.version=i.version AND f.id=i.id ORDER BY f.revision DESC LIMIT 1) AS feedback
    FROM active_review_items i WHERE i.scope=? AND i.version=? ORDER BY i.position,i.original`);
  const trail = db.prepare(`SELECT revision,payload FROM review_feedback
    WHERE scope=? AND version=? AND id=? AND revision<? ORDER BY revision DESC LIMIT ?`);
  const context = db.prepare('SELECT payload,localized,revision FROM active_review_items WHERE scope=? AND version=? AND id=?');
  const linked = db.prepare(`SELECT revision FROM review_feedback WHERE scope=? AND version=? AND id=?
    AND json_extract(payload, '$.taskId')=? AND json_extract(payload, '$.event.fix')=?`);
  const record = db.prepare('INSERT INTO review_feedback VALUES (?,?,?,?,?)');
  const mark = db.prepare(`UPDATE review_items SET passed=?, revision=revision+1
    WHERE scope=? AND version=? AND id=? AND revision=?`);
  const appendFix = db.prepare(`UPDATE review_items SET revision=revision+1
    WHERE scope=? AND version=? AND id=? AND revision=? AND passed=0`);
  function history(scope: string, version: string, id: string, count = 50, before = Number.MAX_SAFE_INTEGER): ReviewRound[] {
    return trail.all(scope, version, id, before, count).map(row => ({
      ...JSON.parse(String(row.payload)), revision: Number(row.revision),
    }));
  }
  function save(scope: string, version: string, id: string, current: number, passed: boolean, feedback?: ReviewFeedback, fix?: string) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const item = context.get(scope, version, id);
      if (!item) {
        db.exec('ROLLBACK');
        return false;
      }
      const changed = fix ? !!appendFix.run(scope, version, id, current).changes :
        !!mark.run(Number(passed), scope, version, id, current).changes;
      if (changed && feedback) {
        // Keep the instructions seen in this round even if a later import changes the page.
        const { steps, expected } = JSON.parse(String(item.payload));
        const { status, repro, actual, commits, taskId, location } = feedback;
        record.run(scope, version, id, current + 1, JSON.stringify({
          status, repro, actual, commits, taskId, location,
          event: { at: Date.now(), steps, expected, localized: !!item.localized, fix },
        }));
      }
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
  const progress = progressStore(db);
  return {
    progress(...args: Parameters<typeof progress>) {
      const result = progress(...args);
      if (result && args[2].action === 'point') revision++;
      return result;
    },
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
          const status = reviewStatus(!!row.passed, feedback?.status);
          if (!row.passed && feedback?.status === 'passed') feedback.status = 'retest';
          return { ...JSON.parse(String(row.payload)), feedback, status,
            mergedFrom: row.sources ? JSON.parse(String(row.sources)) : undefined,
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
    async fix(scope: string, version: string, id: string, current: number, taskId: string, commit: string,
      verify: (item: ReviewItem & { pageInfo?: ReviewTarget }) => Promise<boolean>) {
      const receipt = () => linked.get(scope, version, id, taskId, commit)?.revision;
      const existing = receipt();
      if (existing) return existing === current + 1 ? 'duplicate' : false;
      const row = context.get(scope, version, id);
      if (!row || row.revision !== current) return false;
      const previous = history(scope, version, id, 1)[0];
      if (!previous || previous.taskId !== taskId || previous.status === 'open' || previous.status === 'passed') return false;
      if (!await verify(JSON.parse(String(row.payload)))) return false;
      if (save(scope, version, id, current, false, previous, commit)) return 'recorded';
      return receipt() === current + 1 ? 'duplicate' : false;
    },
    feedback(scope: string, version: string, id: string, current: number, value: ReviewFeedback) {
      if (value.taskId !== undefined && (!value.taskId || value.taskId !== value.taskId.trim())) return false;
      if (value.status === 'rework' && (!value.actual.trim() || !value.repro.trim())) return false;
      return save(scope, version, id, current, value.status === 'passed', value);
    },
    checklist(scope: string, version: string, data: ChecklistRequest) {
      const result = checklist(scope, version, data);
      if (data.action === 'apply' && result.backup && !result.replayed) revision++;
      return result;
    },
    import(scope: string, version: string, items: ReviewItem[]) {
      // Imports can refine recommendations, never the human verdict.
      const changed = checklist(scope, version, { action: 'import', items }).changed!;
      if (changed) revision++;
      return changed;
    },
  };
}

type Request = ProgressRequest | { action: 'list' } | ({ scope: string; version: string } & (
  { action: 'feedback'; id: string; revision: number; value: ReviewFeedback } |
  { action: 'trail'; id: string; before?: number } |
  { action: 'fix'; id: string; revision: number; taskId: string; commit: string } |
  { action: 'status'; id: string; revision: number; status: ReviewStatus } |
  { action: 'prepare'; target: ReviewTarget; identity: string; tree: string } |
  { action: 'generate'; run: ReviewRun; identity: string; tree: string; revision: number; items: PageInput[] } |
  ChecklistRequest | { action: 'read' } | { action: 'import'; items: ReviewItem[] } |
  { action: 'mark'; id: string; revision: number; passed: boolean }
));

export function archiveRoutes(app: FastifyInstance, storage: () => ReturnType<typeof openPreferences>, broadcast: () => void, checkout?: string) {
  const text = { type: 'string', minLength: 1, maxLength: 4096 };
  const id = { type: 'string', pattern: '^[a-zA-Z0-9._-]{1,96}$' };
  const fields = (properties: Record<string, unknown>, optional: Record<string, unknown> = {}) =>
    ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties: { ...properties, ...optional } });
  const taskId = { type: 'string', minLength: 1, maxLength: 256, pattern: '^[^\\x00-\\x1f\\x7f]+$' };
  const commit = { type: 'string', pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' };
  const revision = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
  const key = { scope: text, version: { type: 'string', pattern: '^[0-9]+[.][0-9]+[.][0-9]+$', maxLength: 40 } };
  const optional = { type: 'string', maxLength: 4096 };
  const target = { project: { type: 'integer', minimum: 1 }, site: optional, language: optional };
  const proof = fields({ category: { enum: ['upload', 'reference', 'hash', 'typecheck', 'build'] },
    result: { enum: ['passed', 'failed', 'unknown', 'skipped'] }, location: optional, evidence: optional,
    at: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } });
  const groupPath = { type: 'array', minItems: 1, items: { ...text, pattern: '\\S' } };
  const item = fields({ id, title: text, page: text, note: text, steps: text, expected: text }, { groupPath });
  const items = { type: 'array', minItems: 1, maxItems: 500, items: item };
  const ids = { type: 'array', minItems: 1, maxItems: 500, items: id };
  const token = { type: 'string', pattern: '^[a-f0-9]{64}$' };
  const link = fields({ ...key, id, project: revision });
  const settings = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const point = { action: { const: 'point' }, settings, key: token, revision: settings };
  const change = { oneOf: [
    fields({ mode: { enum: ['upsert', 'replace'] }, items }),
    fields({ mode: { enum: ['remove', 'reorder'] }, ids }),
    fields({ mode: { const: 'merge' }, ids, item }),
    fields({ mode: { const: 'restore' }, backup: token }),
  ] };
  app.post<{ Body: Request }>(routes.archives, {
    bodyLimit: 512 * 1024,
    schemaErrorFormatter(errors) {
      const field = errors.filter(e => e.instancePath && e.instancePath !== '/action' &&
        e.instancePath !== '/change/mode' && e.keyword !== 'oneOf').sort((a, b) =>
          b.instancePath.split('/').length - a.instancePath.split('/').length)[0];
      return new Error(field ? 'invalidReview ' + field.instancePath + ' ' + field.message : 'invalidReviewRequest');
    },
    schema: { body: { oneOf: [
      fields({ action: { const: 'list' } }),
      fields({ action: { const: 'progress' }, settings }),
      fields({ ...point, checked: { type: 'boolean' } }),
      fields({ ...point, link, itemRevision: revision }),
      fields({ ...point, unlink: link }),
      fields({ action: { const: 'read' }, ...key }),
      fields({ action: { const: 'trail' }, ...key, id }, { before: revision }),
      fields({ action: { const: 'fix' }, ...key, id, revision, taskId, commit }),
      fields({ action: { const: 'status' }, ...key, id, revision: { type: 'integer', minimum: 1 },
        status: { enum: ['open', 'processing', 'passed'] } }),
      fields({ action: { const: 'prepare' }, ...key, identity: text, tree: optional, target: fields(target) }),
      fields({ action: { const: 'generate' }, ...key, identity: text, tree: optional, revision: { type: 'integer', minimum: 0 },
        run: fields({ ...target, commit: { type: 'string', pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})?$' },
          gaps: { type: 'array', maxItems: 200, items: text },
          proofs: { type: 'array', maxItems: 500, items: proof } }),
        items: { type: 'array', maxItems: 200, items: fields({ title: text, page: text, template: optional, risk: optional,
          note: optional, steps: optional, expected: optional, sources: { type: 'array', minItems: 1, maxItems: 100, items: text } }, { groupPath }) } }),
      fields({ action: { const: 'feedback' }, ...key, id, revision: { type: 'integer', minimum: 1 },
        value: fields({
          commits: { type: 'array', maxItems: 40, uniqueItems: true, items: commit },
          status: { enum: ['open', 'processing', 'rework', 'retest', 'passed'] },
          actual: { type: 'string', maxLength: 4096 }, repro: { type: 'string', maxLength: 4096 },
        }, { taskId, location: fields({ project: revision, path: text, line: revision }) }) }),
      fields({ action: { const: 'mark' }, ...key, id, passed: { type: 'boolean' }, revision: { type: 'integer', minimum: 1 } }),
      fields({ action: { const: 'import' }, ...key, items }),
      fields({ action: { const: 'query' }, ...key }, { backup: token }),
      fields({ action: { const: 'backups' }, ...key }, { before: revision }),
      fields({ action: { enum: ['preview', 'apply'] }, ...key, revision: token, requestId: id, change }),
    ] } },
  }, async (request, reply) => {
    const data = request.body;
    const external = request.headers['x-twist-import'];
    const site = request.headers['sec-fetch-site'];
    const manual = ['mark', 'status', 'feedback', 'point', 'progress'].includes(data.action);
    const importer = ['import', 'prepare', 'generate', 'fix', 'query', 'backups', 'preview', 'apply'].includes(data.action);
    if (!request.headers.origin || request.headers['x-twist-dev'] !== '1' ||
      (manual && (external !== undefined || site !== 'same-origin')) ||
      (importer && (external !== '1' || site !== undefined))) {
      return reply.code(403).send({ error: manual ? 'manualReviewOnly' : 'invalidReviewClient' });
    }
    const store = storage();
    const { archives } = store;
    const entries = store.projects.entries();
    if (data.action === 'progress' || data.action === 'point') {
      const result = archives.progress(store.review(), entries, data);
      if (!result) return reply.code(409).send();
      if (data.action === 'point') broadcast();
      return result;
    }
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
    if (data.action === 'query' || data.action === 'backups' || data.action === 'preview' || data.action === 'apply') {
      if (scope === 'app' || !scopes.some(item => item.scope === scope)) {
        return reply.code(400).send({ error: 'invalidChecklistScope' });
      }
      try {
        const result = archives.checklist(scope, version, data);
        if (data.action === 'apply' && result.backup && !result.replayed) broadcast();
        return result;
      } catch (error) {
        if (error instanceof ChecklistError) return reply.code(error.status).send({ error: error.message });
        throw error;
      }
    }
    if (data.action === 'read') return archives.read(scope, version);
    if (data.action === 'trail') return archives.history(scope, version, data.id, 50, data.before);
    if (data.action === 'fix') {
      if (!scopes.some(item => item.scope === scope)) return reply.code(400).send();
      const result = await archives.fix(scope, version, data.id, data.revision, data.taskId, data.commit, async ({ pageInfo }) => {
        const entry = entries.find(p => pageInfo ? p.id === pageInfo.project :
          scope === 'app' ? p.id === appProject : scope === 'project:' + p.id);
        if (!entry || (pageInfo && !reviewTargetMatches(store.review(), scope, pageInfo, entry.parent))) return false;
        if (!await verifiedFix(entry, entries, data.commit).catch(() => false)) return false;
        return store.projects.entries().some(p => p.id === entry.id && p.parent === entry.parent &&
          p.identity === entry.identity && p.path === entry.path) &&
          (!pageInfo || reviewTargetMatches(store.review(), scope, pageInfo, entry.parent));
      });
      if (!result) return reply.code(409).send();
      if (result === 'recorded') broadcast();
      return { revision: data.revision + 1 };
    }
    if (data.action === 'feedback') {
      const location = data.value.location;
      if (location) {
        const { path, project } = location;
        if (!safePath(path) || /^[a-z]:/i.test(path) || sensitive(path)) return reply.code(400).send();
        const entry = entries.find(p => p.id === project);
        const item = archives.read(scope, version).items.find(i => i.id === data.id);
        if (!entry || !item || (item.pageInfo
          ? item.pageInfo.project !== project || !reviewTargetMatches(store.review(), scope, item.pageInfo, entry.parent)
          : scope === 'app' ? project !== appProject : scope !== 'project:' + project)) return reply.code(409).send();
      }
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
    } catch (error) {
      if (error instanceof ChecklistError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  });
}
