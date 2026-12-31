export type ClientKind = 'web' | 'desktop';

export interface EditorPosition {
  lineNumber: number; column: number; top: number; left: number;
  selections?: { selectionStartLineNumber: number; selectionStartColumn: number; positionLineNumber: number; positionColumn: number }[];
}
export type HistoryMode = 'hunks' | 'full';
export interface DiffPosition { mode?: HistoryMode; row?: number; within?: number; left?: number; bottom?: boolean }
export interface SearchOptions {
  directory: string; include: string; exclude: string; opened: boolean;
  caseSensitive: boolean; wholeWord: boolean; regex: boolean;
  tabs: { path: string; draft?: FileContent }[];
  replacement?: string;
}
export interface FileMatch {
  highlight?: [number, number];
  endLine?: number; endColumn?: number; occurrences?: number;
  edit?: { from: number; to: number; before: string; after: string; version: string; draft: boolean };
  path: string; score: number; line?: number; column?: number; snippet?: string;
}
export interface SearchCursor { path: string; skip: number; version?: string }
export interface FileResults { matches: FileMatch[]; limited: boolean; next?: SearchCursor }
export interface FileDraft { base: FileContent; text: string }
export interface OpenFile {
  order?: Partial<Record<'strip' | 'opened' | 'pinned', number>>;
  project: number; path: string; preview: boolean; pinned: boolean; closed: boolean;
  editing: boolean; file?: FileDraft; editor?: EditorPosition;
}
export interface TerminalLayout {
  listed: boolean;
  listWidth?: number;
  ratio: number;
  stacked?: boolean;
  order?: string[];
  groups?: { ids: string[]; stacked?: boolean }[];
}
export interface GraphEndpoint { slot: string; name: string; target: string; local: boolean; commit?: boolean }
export interface GraphBoundary {
  page: number; lanes: string[]; colors?: number[];
}
export interface GraphAnchor extends GraphBoundary {
  scope?: string;
  viewport?: GraphBoundary;
  pair?: { from?: GraphEndpoint; to: GraphEndpoint };
  revision?: string; oid?: string; base?: string;
  sync?: string; side?: 'ahead' | 'behind'; rangePage?: number; commit?: string; track?: string;
}
export interface WorkbenchLocation {
  selected?: number;
  source?: { kind: 'graph' } | { kind: 'diff'; draft: string; side: ChangeSide; path: string } | { kind: 'file'; path: string } | HistorySelection;
  diff?: DiffPosition;
}
export interface TerminalPosition { session: string; top?: number; query?: string; index?: number }
export interface ProjectView {
  search?: { mode: 'names' | 'contents'; scope: string; input: string; filter: string; expanded: boolean;
    settings: Omit<SearchOptions, 'tabs'>; selected: number; top: number };
  graphLayout?: { tree: boolean; treeWidth?: number; closed?: string[]; compact: boolean; sizes: Record<string, number>; search?: string };
  project: number; expandedFolders: string[]; treeTop: number; listTop: number;
  last?: WorkbenchLocation['source']; treePath?: string;
  right: string; bottom: string; filter: string; expanded: number[];
  graph?: GraphAnchor; graphOpen?: boolean; graphTop?: number;
  graphFiles?: { target: string; tree: boolean; height?: number; closed: string[] };
  terminalLayout: TerminalLayout; terminal: string; terminalSplit?: string[];
}
export interface WorkspaceView extends WorkbenchLocation {
  trail?: { back: WorkbenchLocation[]; forward: WorkbenchLocation[]; comparisons: WorkbenchLocation[] };
  projectViews?: ProjectView[];
  terminalPositions?: TerminalPosition[];
  workspace?: string;
  workspaceProfile?: { ids: number[]; profile: string };
  tabs?: OpenFile[];
  tab: string;
  right: string;
  bottom: string;
  terminal: string;
  terminalSplit?: string[];
  terminalLayout?: TerminalLayout;
  editing?: boolean;
  expandedFolders: string[];
  filter: string;
  expanded: number[];
  wrapped: boolean;
  file?: FileDraft;
  editor?: EditorPosition;
  commit?: { draft: string; message: string };
  review: { positions?: { group: string; item: string }[]; scope?: string; release?: string; revision: number; language: string; page: string; custom: string; ids: number[]; done: string[] };
}
export type Theme = 'system' | 'dark' | 'light';
export type Language = 'en' | 'zh';
export type ClockMode = 'off' | 'fullscreen' | 'always';

export type Panel = 'left' | 'right' | 'bottom';
export type RightTab = 'details' | 'review' | 'files' | 'records';
export type Layout = Record<Panel, number> & Record<`${Panel}Open`, boolean> & {
  leftTab?: 'files' | 'search' | 'git'; rightTab?: RightTab; rightOrder?: RightTab[]; allNotes?: boolean;
};

export type TerminalConfirmation = 'idleShell' | 'serviceTerminal';
export interface Preferences {
  checkoutNewBranch: boolean;
  changePathTree: boolean;
  autoSave: boolean;
  restoreTerminals: boolean;
  skippedConfirmations: TerminalConfirmation[];
  theme: Theme;
  language: Language;
  clock: ClockMode;
  layout: Layout;
}

export interface ProjectGroup { name: string; collapsed: boolean; ids: number[] }
export interface ReviewItem {
  id: string; title: string; note: string; page: string; steps: string; expected: string;
  groupPath?: string[];
}
export type ReviewStatus = 'open' | 'processing' | 'passed';
export interface ReviewTarget {
  project: number;
  site: string;
  language: string;
}
export interface ReviewPage extends ReviewTarget {
  template: string;
  risk: string;
  sources: string[];
  samples: string[];
}
export interface ReviewProof {
  category: 'upload' | 'reference' | 'hash' | 'typecheck' | 'build';
  result: 'passed' | 'failed' | 'unknown' | 'skipped';
  location: string;
  evidence: string;
  at: number;
}
export interface ReviewRun extends ReviewTarget {
  commit: string;
  gaps: string[];
  proofs: ReviewProof[];
}
export interface ReviewLink {
  project: number; scope: string; version: string; id: string;
}
export interface ReviewPoint {
  key: string; revision: number; checked: boolean; links: ReviewLink[];
}
export interface ReviewLocation {
  project: number; path: string; line: number;
}
export interface ReviewFeedback {
  location?: ReviewLocation;
  taskId?: string;
  commits: string[];
  repro: string;
  actual: string;
  status: ReviewStatus | 'rework' | 'retest';
}
export interface ReviewRound extends ReviewFeedback {
  revision: number;
  event?: { at: number; fix?: string; steps: string; expected: string; localized: boolean };
}
export interface ReviewArchive {
  summary?: string;
  runs: ReviewRun[];
  scope: string; version: string; items: (ReviewItem & {
    mergedFrom?: string[]; pageInfo?: ReviewPage; feedback?: ReviewFeedback; status: ReviewStatus; passed: boolean; localized: boolean; revision: number;
  })[];
}
export interface WorkspaceSnapshot {
  branchCheck?: { id: number; token: string; restorePaths?: string[] };
  archiveRevision: number;
  noteRevision: number;
  groups: ProjectGroup[];
  focusOrder: number[];
  projects: Project[];
  review: ReviewSettings;
  previews: PreviewTask[];
  terminals: TerminalSession[];
  terminalDirectory: { path: string; version: string };
  preferences: Preferences;
  preferencesRevision: number;
  clients: Record<ClientKind, number>;
  runtime: {
    platform: string;
    arch: string;
    node: string;
    port: number;
  };
}

export type PreferenceChange = { checkoutNewBranch: boolean } | { changePathTree: boolean } | { restoreTerminals: boolean } | { autoSave: boolean } | { resetConfirmations: true } | { theme: Theme } | { language: Language } | { clock: ClockMode } | { layout: Partial<Layout> };

export type Manager = 'npm' | 'pnpm' | 'yarn';
export type ServiceState = 'off' | 'stopped' | 'starting' | 'running' | 'stopping' | 'external' | 'occupied' | 'failed' | 'missing' | 'installing';
export interface ProjectGit {
  root: string;
  linked: boolean;
  scoped: boolean;
}
export interface Project {
  git?: ProjectGit;
  id: number;
  parent: number | null;
  name: string;
  path: string;
  group: string;
  branch: string;
  mainReminder: boolean;
  focused?: boolean;
  commit: string;
  port: number | null;
  manager: Manager;
  script: string;
  scripts: string[];
  automatic: boolean;
  changed: boolean;
  packageVersion?: string;
  changeCounts?: { staged: number; changes: number; total: number; conflicts: number; missing: boolean; history?: string };
  fetchedAt?: number;
  gitBusy?: boolean;
  gitProgress?: { action: 'commitStaged' | 'undoCommit' | 'switchBranch' | 'renameBranch' | 'deleteBranch' | 'createBranch' | 'mergeBranch' | 'stashChanges' | 'publishGitHub' } | { action: Extract<GitAction, { remote: string }>['action']; remote: string };
  tracking?: { upstream: string; ahead: number; behind: number };
  unpublished?: boolean;
  needsInstall: boolean;
  installVersion: string;
  canCopyEnv: boolean;
  readIssue?: 'projectAccessDenied' | 'projectReadFailed' | 'projectPackageMissing' | 'projectPackageInvalid';
  desktopAccessDenied?: boolean;
  packageState?: 'packageFound' | 'fileAbsent' | 'badPackage' | 'scanFailed';
  envFiles?: string[] | null;
  version: string;
  state: ServiceState;
  managed: boolean;
  pid?: number;
  memory?: number;
  url?: string;
  homepage?: string;
  task?: 'installed' | 'installFailed';
}

export interface ToolUsage { cpu?: number; bytes: number }
export interface ProcessUsage extends ToolUsage { pid: number; type: string; name?: string }
export interface DesktopUsage extends ToolUsage { processes: ProcessUsage[] }
export interface SessionUsage {
  number: number; project: number | null; name?: string; service?: boolean; install?: boolean;
  processes: (ProcessUsage & { parent: number })[];
}
export interface ServerUsage extends ToolUsage { pid: number; at: number; sessions?: SessionUsage[] }
export type ServiceSample = Pick<Project, 'id' | 'state' | 'managed' | 'pid' | 'memory' | 'url' | 'task'>;
export interface Candidate {
  path: string; name: string; duplicate: boolean;
  invalid?: boolean; badWorkspace?: boolean; canReveal?: boolean; git?: ProjectGit; branch?: string;
}
interface Named { id: string; name: string }
export interface ReviewConfig {
  sites: (Named & { dir: string })[];
  groups: (Named & { sites: string[] })[];
  languages: Record<string, string>;
  defaultLanguage: string;
  pages: (Named & { path: string })[];
  defaultPage: string;
  versions: {
    name: string;
    checks: { name: string; sites: string[]; groups: string[]; pages: string[]; points: string[] }[];
    note?: string;
  }[];
}
export interface ReviewSettings {
  revision: number;
  config: ReviewConfig;
  bindings: Record<string, number>;
}
export interface PreviewTask {
  id: number;
  state: 'queued' | 'starting' | 'stopping' | 'failed';
  error?: string;
}
export type PreviewAction = 'preview' | 'previewForeground' | 'previewBackground';
export type ReviewAction =
  | ({ action: 'saveReview' } & ReviewSettings)
  | { action: PreviewAction | 'startSelected'; revision: number; targets: Pick<Project, 'id' | 'version'>[]; path: string }
  | { action: 'stopSelected'; ids: number[] };
export interface Selection { token: string; folders: Candidate[] }
export type ProjectAction =
  | { action: 'orderFocus'; before: number[]; ids: number[] }
  | { action: 'focus'; id: number; focused: boolean }
  | { action: 'openHomepage'; id: number; version: string; homepage: string }
  | ReviewAction
  | { action: 'choose'; source: 'folder' | 'workspace' }
  | { action: 'revealCandidate'; token: string; index: number }
  | { action: 'import'; token: string; indexes: number[]; group?: string }
  | { action: 'organize'; before: ProjectGroup[]; groups: ProjectGroup[] }
  | { action: 'move'; id: number; target: number; after: boolean }
  | { action: 'save'; id: number; version: string; mainReminder: boolean; name: string; group: string | null; port: number | null; manager: Manager; script: string }
  | { action: 'remove' | 'start' | 'install' | 'syncEnv'; id: number; version: string }
  | { action: 'restart'; id: number; version: string; session: string }
  | { action: 'stop' | 'reveal' | 'open'; id: number };

export type ChangeSide = 'changes' | 'staged' | 'conflict';
export interface Change {
  id: string;
  path: string;
  old?: string;
  xy: string;
  changes: boolean;
  staged: boolean;
  conflict: boolean;
  partial?: boolean;
  blocked?: boolean;
  restorable?: boolean;
  trash?: 'trash' | 'recycle';
  unstage?: string;
  version?: string;
  stamp?: string;
}
export interface ConflictContent { ours: string; theirs: string; text: string }
export interface GitStatus {
  rebase?: { branch?: string; pick?: string };
  revision?: string;
  version: string;
  history: string;
  head: string;
  hash: string;
  draft: string;
  files: Change[];
  commit?: string | null;
  remote?: {
    unpublished: boolean;
    targets: {
      name: string; version?: string; upstream?: string; pushBranch?: string; publish?: boolean; preferred?: boolean; missing?: boolean;
      pushCounts?: { ahead: number; behind: number }; fetchedAt?: number;
      counts?: { ahead: number; behind: number };
    }[];
  } | null;
}
export interface HistoryEntry {
  oid: string;
  target: string;
  subject: string;
  message: string;
  author: string;
  time: number;
  singleParent: boolean;
  root: boolean;
}
export interface HistoryPage {
  entries: HistoryEntry[];
  more: boolean;
  pending: boolean;
}
export interface HistoryRefs {
  outgoing?: string[];
  labels: Record<string, string[]>;
  bases: { name: string; local: boolean; remote?: string; target: string }[];
  upstream?: string;
}
export interface HistoryFile { id: string; path: string; old?: string; state: string; blocked: boolean }
export interface LineBlame {
  commit?: Pick<HistoryEntry, 'oid' | 'author' | 'time' | 'subject' | 'target'> & { path: string; line: number };
}
export interface FileHistoryPage {
  entries: (Pick<HistoryEntry, 'oid' | 'author' | 'time' | 'subject' | 'target'> & { file: HistoryFile })[];
  more: boolean;
}
export interface GraphEntry {
  oid: string; parents: string[]; target: string; subject: string; author: string; time: number; head: boolean;
  labels: { kind: 'heads' | 'remotes' | 'tags'; name: string }[];
}
export interface GraphPair {
  target: string; reverse: string; sameTree: boolean; ahead?: number; behind?: number;
}
export interface GraphBranch {
  refId: string;
  target: string; name: string; local: boolean; current: boolean; oid: string;
  relation?: GraphPair; unpublished?: boolean;
  upstream?: { name: string; target?: string }; sync?: GraphPair; unresolved?: boolean;
}
export interface GraphPage extends Pick<HistoryRefs, 'upstream' | 'outgoing'> {
  entries: GraphEntry[]; pageSize: number; more: boolean; revision: string; branches: GraphBranch[]; tags: { name: string; oid: string }[];
}
export interface GraphRange {
  entries: Pick<GraphEntry, 'oid' | 'subject' | 'target'>[]; more: boolean;
}
export interface HistorySelection {
  kind: 'history'; project: number; history: string; target: string; logPage: string;
  file: string; path: string; label: string;
}
export interface DiffPage {
  version: string;
  lineDigits?: [number, number];
  changes: number[];
  total: number;
  pageSize: number;
  page: number;
  sourcePath?: string;
  oldPath?: string;
  rows: [string, string, (number | null)?, (number | null)?][];
}
export interface LocalBranch {
  refOid: string;
  name: string; target: string; occupied: boolean; current: boolean;
  checkout?: string; create?: boolean; unavailable?: boolean;
}
export type GitAction =
  | { action: 'saveConflict'; file: string; text: string; version: string; projectVersion: string }
  | { action: 'stageConflict'; file: string; version: string; projectVersion: string }
  | { action: 'continueRebase' | 'abortRebase'; version: string; projectVersion: string }
  | { action: 'publishGitHub'; name: string; login: string; proof: string; visibility: 'private' | 'public'; version: string; projectVersion: string }
  | { action: 'createBranch'; name: string; checkout: string; target: string; version: string; projectVersion: string }
  | { action: 'mergeBranch'; target: string; noFastForward: string; version: string; projectVersion: string }
  | { action: 'stashChanges'; message: string; untracked: string; keepIndex: string; version: string; projectVersion: string }
  | { action: 'renameBranch'; name: string; target: string; version: string; projectVersion: string }
  | { action: 'switchBranch' | 'deleteBranch'; target: string; version: string; projectVersion: string }
  | { action: 'restoreFile'; file: string; side: 'changes'; version: string; projectVersion: string; trashCount?: string }
  | { action: 'restoreGroup'; side: 'changes'; version: string; projectVersion: string; trashCount?: string }
  | { action: 'stageFile' | 'unstageFile'; file: string; side: ChangeSide; version: string }
  | { action: 'stageGroup' | 'unstageGroup'; side: ChangeSide; version: string }
  | { action: 'stageDirectory' | 'unstageDirectory'; side: 'staged' | 'changes'; file: string; depth: string; version: string }
  | { action: 'commitStaged'; message: string; version: string }
  | { action: 'undoCommit'; oid: string; version: string; projectVersion: string }
  | { action: 'revertCommit'; oid: string; page: string; version: string }
  | { action: 'fetchRemote' | 'pullBranch' | 'pullRebase' | 'pushBranch' | 'publishBranch'; remote: string; version: string };
export type LintResult =
  | { state: 'lintPermission'; token: string }
  | { state: 'lintUnavailable' | 'lintFailed' }
  | { state: 'lintActive'; messages: { line: number; column: number; endLine?: number; endColumn?: number;
      severity: 1 | 2; message: string; ruleId?: string }[] };

export interface FileContent { text: string; version: string; readOnly?: boolean }
export interface DirectoryItem { name: string; directory: boolean }
export type FileMutation = { projectVersion: string } & (
  | { action: 'create'; path: string }
  | { action: 'move' | 'copy'; path: string; to: string; version: string }
);
export type FileRequest =
  | { action: 'locate'; path: string }
  | { action: 'list'; path: string }
  | { action: 'read'; path: string; version: string }
  | { action: 'save'; path: string; version: string; text: string };

export interface TerminalSession {
  install?: boolean;
  name?: string;
  service?: boolean;
  serviceOutput?: boolean;
  exit?: { exitCode: number; signal?: string; stopped?: boolean };
  id: string;
  number: number;
  project: number | null;
  path: string;
  cwd?: string;
  clients: number;
  joins: number;
}

export type StreamTarget = { kind: 'terminal'; session: string };
export type ConsoleAction =
  | { action: 'split'; session: string; cwd: string }
  | { action: 'template'; project: number; version: string; relative: string; name: string }
  | { action: 'start'; project: number | null; version: string }
  | { action: 'end'; session: string }
  | { action: 'removeTerminal'; session: string; clients: number; joins: number; exited: boolean; mode?: 'try' | 'checked' | 'remember' }
  | { action: 'rename'; session: string; name: string }
  | { action: 'choose' | 'home' }
  | ({ action: 'attach' } & StreamTarget);

export type TerminalCommand = [start: number, output: number, end: number, failed: boolean, tail?: number | null];
export type TerminalDirectory = [row: number, path: string];
export type ConsoleFrame =
  | { type: 'exit' }
  | { type: 'screen'; text: string; cols: number; rows: number; directories?: TerminalDirectory[]; commands?: TerminalCommand[] }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'output'; text: string; directories?: TerminalDirectory[]; commands?: TerminalCommand[] };

export type NoteBlock = { kind: 'text' | 'mark' | 'image' | 'task' | 'checked' | 'code'; value: string };
export interface WorkflowStep {
  title: string; file: string; instruction: string; check: string; evidence: number; done: boolean;
}
export interface Note {
  id: number; revision: number; project: number; version: string; title: string;
  original: string; steps: WorkflowStep[]; template: number;
  check: string; blocks: NoteBlock[]; kind: 'capture' | 'work' | 'todo' | 'private' | 'template' | 'run'; day: string; done: boolean;
}
export type NoteIndex = Omit<Note, 'blocks'> & {
  words?: string; createdAt?: number; updatedAt?: number; archived?: boolean;
  preview?: NoteBlock[];
};
