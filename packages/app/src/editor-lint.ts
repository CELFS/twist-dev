import { editor, MarkerSeverity } from 'monaco-editor/editor';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import type { LintResult, Project } from '@twist/types';
import type { scriptFeatures } from './script-folding';

export interface LintStatus {
  state: LintResult['state'];
  path: string;
  allow?: () => void;
}

export function watchLint(model: editor.ITextModel, path: string, project: Project,
  script: NonNullable<ReturnType<typeof scriptFeatures>>, notify: (status?: LintStatus) => void) {
  if (path.split('/').includes('node_modules')) return;
  let timer: number;
  let active: AbortController | undefined;
  function clear() {
    clearTimeout(timer);
    active?.abort();
    if (!model.isDisposed()) editor.setModelMarkers(model, 'twist-eslint', []);
  }
  async function check(consent: string) {
    const version = model.getVersionId();
    const { signal } = active = new AbortController();
    const current = () => !signal.aborted && !model.isDisposed() && model.getVersionId() === version;
    if (!await script.analyze(model) || !current()) return;
    try {
      const result = await workspaceRequest<LintResult>(routes.files, project.id,
        { action: 'lint', path, text: model.getValue(), consent }, signal);
      if (!current()) return;
      if (result.state === 'lintActive') {
        editor.setModelMarkers(model, 'twist-eslint', result.messages.map(item => ({
          source: 'ESLint', code: item.ruleId, message: item.message,
          severity: item.severity === 2 ? MarkerSeverity.Error : MarkerSeverity.Warning,
          startLineNumber: item.line, startColumn: item.column,
          endLineNumber: item.endLine ?? item.line, endColumn: item.endColumn ?? item.column,
        })));
      }
      notify({ state: result.state, path: project.path, allow: result.state === 'lintPermission' ? () => {
        if (!current()) return;
        clear();
        void check(result.token);
      } : undefined });
    } catch {
      if (current()) notify({ state: 'lintFailed', path: project.path });
    }
  }
  function schedule() {
    clear();
    notify();
    timer = window.setTimeout(() => void check(''), 250);
  }
  const change = model.onDidChangeContent(schedule);
  schedule();
  return () => { change.dispose(); clear(); };
}
