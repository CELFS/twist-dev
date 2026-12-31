// Command ids are translation keys. Availability and the target belong to the invoking view.
const locations = ['copyEntryName', 'copyRelativePath', 'copyAbsolutePath', 'showInFinder'] as const;
const editing = ['editorUndo', 'editorRedo', 'contextCut', 'contextCopy', 'contextPaste', 'editorSelectAll'] as const;
export const contextCommands = {
  project: ['files', 'git', 'projectTerminal', 'commitGraph', 'copyName', 'copyAbsolutePath', 'openFolder', 'projectSettings'],
  tree: ['contextOpenFile', 'newFile', 'renameFile', 'moveFile', 'copyFile', ...locations],
  tab: ['pinFile', 'unpinFile', 'locateFile', ...locations, 'close', 'closeOtherFiles', 'reopenFile', 'closeUnpinnedFiles'],
  search: ['contextOpenFile', ...locations],
  changes: ['contextOpenDiff', 'contextOpenFile', ...locations],
  commit: ['copyFullHash', 'copyShortHash', 'copySubject', 'copyCommitLine'],
  graphBranch: ['graphLocateTip', 'graphFilterBranch', 'graphCompareCurrent', 'graphCompareUpstream',
    'switchBranch', 'jumpWorktree', 'graphCreateFrom', 'graphMergeIntoCurrent', 'renameBranch', 'deleteBranch',
    'copyBranchName', 'copyFullHash', 'copyShortHash'],
  history: ['contextOpenDiff', ...locations],
  editor: [...editing, ...locations, 'save', 'editorCommands', 'editorLastEdit'],
  text: editing,
  terminal: ['contextCopy', 'contextPaste', 'editorSelectAll', 'searchOutput', 'clearScreen',
    'previousCommand', 'nextCommand', 'failedCommand', 'selectCommandOutput', 'copyCommandOutput', 'foldCommandOutput'],
} as const;

export type CommandContext = keyof typeof contextCommands;
export type ContextCommand = (typeof contextCommands)[CommandContext][number];

// Display only. Native controls, Monaco and the terminal own their respective bindings.
export function commandHint(context: CommandContext, command: ContextCommand, mac: boolean) {
  if (context === 'terminal') {
    if (command === 'searchOutput') return mac ? '⌘F' : 'Ctrl+Shift+F';
    if (command === 'editorSelectAll' || !mac) return;
  }
  const mod = mac ? '⌘' : 'Ctrl+';
  switch (command) {
    case 'contextCut': return mod + 'X';
    case 'contextCopy': return mod + 'C';
    case 'contextPaste': return mod + 'V';
    case 'editorUndo': return mod + 'Z';
    case 'editorRedo': return mac ? '⇧⌘Z' : 'Ctrl+Y';
    case 'editorSelectAll': return mod + 'A';
    case 'editorCommands': return 'F1';
    case 'editorLastEdit': return mac ? '⌘K Q' : 'Ctrl+K Ctrl+Q';
    case 'save': return mod + 'S';
  }
}
