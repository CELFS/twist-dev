import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { editor } from 'monaco-editor/editor';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import type { LineBlame } from '@twist/types';
import { LineHint, type LineActions } from './line-hint';

export interface LineHistory extends LineActions {
  old: string; change?: string;
}

interface Hint extends LineBlame {
  view: editor.ICodeEditor; line: number; signal: AbortSignal; key: string;
}

export function useLineBlame(instance: React.RefObject<editor.ICodeEditor | null>, project: number, path: string,
  history?: LineHistory) {
  const [hint, show] = useState<Hint>();
  const { version, old, change } = history ?? {};
  const key = JSON.stringify([project, path, version, old, change]);
  const active = useRef<AbortController>(undefined);
  // Invalidate the panel and any pending navigation before a new tab or revision paints.
  useLayoutEffect(() => () => active.current?.abort(), [key]);
  useEffect(() => {
    const view = instance.current;
    const model = view?.getModel();
    if (!view || !model || !version || old === undefined) return;
    let timer: number;
    let last: number | undefined;
    function clear() {
      window.clearTimeout(timer);
      active.current?.abort();
      show(undefined);
    }
    const schedule = () => {
      clear();
      const line = last = view.getPosition()?.lineNumber;
      if (!line || view.inComposition) return;
      const revision = model.getVersionId();
      const { signal } = active.current = new AbortController();
      timer = window.setTimeout(async () => {
        // Monaco has an extra empty line after a final newline. Git has no line there.
        if (signal.aborted || (line === model.getLineCount() && !model.getLineLength(line))) return;
        try {
          const result = await workspaceRequest<LineBlame>(routes.git, project, {
            action: 'viewLineBlame', path, version, old, line: String(line), text: model.getValue(),
          }, signal);
          if (!signal.aborted && model.getVersionId() === revision && view.getPosition()?.lineNumber === line) {
            show({ ...result, view, line, signal, key });
          }
        } catch {
          // A stale checkout or an unreadable path has no reliable attribution.
        }
      }, 250);
    };
    const cursor = view.onDidChangeCursorPosition(event => {
      if (last !== event.position.lineNumber) schedule();
    });
    const content = model.onDidChangeContent(schedule);
    schedule();
    return () => { cursor.dispose(); content.dispose(); clear(); };
  }, [instance, project, path, version, old, key]);
  if (!history || !hint || hint.key !== key || hint.signal.aborted) return null;
  return <EditorHint project={project} history={history} hint={hint} />;
}

function EditorHint({ project, history, hint }: { project: number; history: LineHistory; hint: Hint }) {
  const { view, line, signal, commit } = hint;
  const [node] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    const model = view.getModel()!;
    const column = model.getLineMaxColumn(line);
    const widget: editor.IContentWidget = {
      getId: () => 'twist.lineBlame', getDomNode: () => node, suppressMouseDown: true,
      getPosition: () => ({ position: { lineNumber: line, column }, preference: [editor.ContentWidgetPositionPreference.EXACT] }),
    };
    function fit() {
      const end = view.getScrolledVisiblePosition({ lineNumber: line, column });
      if (!end) return;
      const layout = view.getLayoutInfo();
      node.style.width = Math.max(0, layout.contentLeft + layout.contentWidth - layout.verticalScrollbarWidth - end.left) + 'px';
    }
    view.addContentWidget(widget);
    fit();
    const layout = view.onDidLayoutChange(fit);
    const scroll = view.onDidScrollChange(fit);
    return () => { layout.dispose(); scroll.dispose(); view.removeContentWidget(widget); };
  }, [view, line, node]);
  return <LineHint project={project} history={history} node={node} signal={signal} commit={commit} />;
}
