import { workspaceRequest } from '@twist/client';
import { dependencyTypePath, routes } from '@twist/core';
import type { FileContent } from '@twist/types';
import type { FileTab } from './file-tabs';
import type { ScriptRead } from './script-project';

export function scriptReader(project: number, tabs: FileTab[], signal: AbortSignal, action: 'read' | 'readScript'): ScriptRead {
  const drafts = new Map<string, string>();
  for (const tab of tabs) {
    if (tab.project === project && tab.draft.current) drafts.set(tab.path, tab.draft.current.text);
  }
  return async path => {
    if (signal.aborted || path === '.env.local') return;
    if (drafts.has(path)) return drafts.get(path);
    try {
      const dependency = dependencyTypePath(path);
      return (await workspaceRequest<FileContent>(routes.files, project,
        { action: dependency ? 'readDeclaration' : action, path, version: '' }, signal)).text;
    } catch { return undefined; }
  };
}
