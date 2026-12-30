import type { TerminalWorkspace } from './terminal-paths';

declare global {
  interface Window { twistTerminalDrop?: () => string[] | null }
}

const treeType = 'application/x-twist-file-entry';
let entry: { id: number; path: string } | undefined;

export function terminalFileDrag(id: number, path: string) {
  return {
    draggable: true,
    onDragStart(event: React.DragEvent) {
      if (!event.isTrusted) return;
      entry = { id, path };
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData(treeType, 'copy');
    },
    onDragEnd() { entry = undefined; },
  };
}

export function acceptsPaths(event: React.DragEvent) {
  const types = event.dataTransfer.types;
  return event.isTrusted && (types.includes('Files') || entry && types.includes(treeType));
}

export function quotePaths(paths: string[], windows: boolean) {
  if (!paths.length || paths.some(path => !(windows ? /^(?:[a-z]:\\|\\\\)/i : /^\//).test(path) ||
    /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(path))) return;
  // PowerShell treats typographic single quotes as delimiters as well.
  return paths.map(path => "'" + (windows ? path.replace(/['‘’‚‛]/g, '$&$&') : path.replaceAll("'", "'\\''")) + "'").join(' ');
}

export function droppedPaths(event: React.DragEvent, workspace: TerminalWorkspace) {
  const windows = workspace.platform === 'win32';
  if (event.dataTransfer.types.includes('Files')) return quotePaths(window.twistTerminalDrop?.() ?? [], windows);
  const item = entry;
  entry = undefined;
  if (!item) return;
  const project = workspace.projects.find(p => p.id === item.id && p.state !== 'missing');
  if (!project) return;
  const root = project.path.replace(/[\\/]$/, '');
  const path = windows ? root + '\\' + item.path.replaceAll('/', '\\') : root + '/' + item.path;
  return quotePaths([path], windows);
}
