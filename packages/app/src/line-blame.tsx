import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { editor } from 'monaco-editor/editor';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { HistoryFile, HistorySelection, LineBlame } from '@twist/types';
import { Tooltip } from '@twist/ui';
import { CommandWorkspace, copyText } from './context-menu';

export interface LineHistory {
  version: string; old: string; change?: string;
  open: (selection: HistorySelection) => void;
  graph: (oid: string) => void;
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
  return <LineHint project={project} history={history} hint={hint} />;
}

function LineHint({ project, history, hint }: { project: number; history: LineHistory; hint: Hint }) {
  const { t, i18n } = useLocale();
  const { notify } = useContext(CommandWorkspace)!;
  const { view, line, signal, commit } = hint;
  const [node] = useState(() => document.createElement('div'));
  const opening = useRef(false);
  useLayoutEffect(() => {
    const model = view.getModel()!;
    const column = model.getLineMaxColumn(line);
    const widget: editor.IContentWidget = {
      getId: () => 'twist.lineBlame', getDomNode: () => node, suppressMouseDown: true,
      getPosition: () => ({ position: { lineNumber: line, column }, preference: [editor.ContentWidgetPositionPreference.EXACT] }),
    };
    view.addContentWidget(widget);
    return () => view.removeContentWidget(widget);
  }, [view, line, node]);
  async function diff() {
    if (!commit || signal.aborted || opening.current) return;
    opening.current = true;
    const { oid, path, target } = commit;
    const selection = { history: history.version, target, logPage: 'f' + oid };
    try {
      const files = await workspaceRequest<HistoryFile[]>(routes.git, project, { action: 'viewHistoryFiles', ...selection }, signal);
      if (signal.aborted) return;
      const file = files.find(item => item.path === path && !item.blocked);
      if (!file) throw new Error('sourceUnavailable');
      history.open({ ...selection, kind: 'history', project, file: file.id, path, label: oid.slice(0, 8) });
    } catch (error) {
      if (!signal.aborted) notify((error as Error).message, path, project);
    } finally { opening.current = false; }
  }
  if (!commit) return <Tooltip.Root>
    <Tooltip.Portal forceMount container={node}><span className="line-blame">{t('lineUncommitted')}</span></Tooltip.Portal>
  </Tooltip.Root>;
  const { author, time, oid, subject } = commit;
  const date = new Date(time);
  const short = date.toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' });
  return <Tooltip.Root>
    <Tooltip.Portal forceMount container={node}>
      <Tooltip.Trigger asChild>
        <span className="line-blame">{author} · {short} · {subject || oid.slice(0, 8)}</span>
      </Tooltip.Trigger>
    </Tooltip.Portal>
    <Tooltip.Portal>
      <Tooltip.Content side="bottom" align="start" sideOffset={6} collisionPadding={8} aria-label={subject || oid}
        className="tip commit-tip custom-scrollbar">
        <strong>{subject || oid.slice(0, 8)}</strong>
        <span className="muted">{author} · {date.toLocaleString(i18n.language)}</span>
        <code>{oid}</code>
        <span>{commit.path}:{commit.line}</span>
        <div className="flex flex-wrap gap-1">
          <button type="button" className="action" onClick={() => void copyText(oid, notify, project)}>{t('copyFullHash')}</button>
          <button type="button" className="action" onClick={diff}>{t('lineCommitDiff')}</button>
          <button type="button" className="action" onClick={() => history.graph(oid)}>{t('lineCommitGraph')}</button>
        </div>
      </Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
