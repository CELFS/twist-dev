import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { routes } from '@twist/core';
import { workspaceRequest } from '@twist/client';
import type { Change, HistorySelection, LineBlame } from '@twist/types';
import { CommandWorkspace } from './context-menu';
import type { DiffCursor } from './diff-lines';
import { LineHint } from './line-hint';

// Keep the hint out of the virtual rows, their text selection and scroll measurements.
function positionHint(output: HTMLElement, node: HTMLElement, signal: AbortSignal) {
  function place() {
    const line = output.querySelector<HTMLElement>('[data-caret]');
    if (!line) { node.hidden = true; return; }
    const frame = output.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(line);
    const rects = Array.from(range.getClientRects()).filter(rect => rect.width);
    const y = line.getBoundingClientRect().top + parseFloat(line.style.getPropertyValue('--caret-y'));
    const last = rects.findLast(rect => Math.abs(rect.top - y) < 2);
    if (!last || last.top < frame.top || last.bottom > frame.top + output.clientHeight) { node.hidden = true; return; }
    const right = Math.max(...rects.filter(rect => Math.abs(rect.top - last.top) < 2).map(rect => rect.right));
    const width = frame.left + output.clientWidth - right - 24;
    node.hidden = false;
    // Long lines and narrow previews keep their code visible; use the existing toolbar.
    if (width < 84 || right < frame.left) {
      node.removeAttribute('style');
      return;
    }
    const parent = node.closest('.editor-panel')!.getBoundingClientRect();
    Object.assign(node.style, { position: 'absolute', left: right - parent.left + 16 + 'px',
      top: (last.top + last.bottom) / 2 - parent.top - 10 + 'px', maxWidth: width + 'px' });
  }
  const observer = new MutationObserver(place);
  observer.observe(output, { childList: true, subtree: true });
  const resize = new ResizeObserver(place);
  resize.observe(output);
  output.addEventListener('scroll', place, { signal });
  signal.addEventListener('abort', () => { observer.disconnect(); resize.disconnect(); node.hidden = true; }, { once: true });
  place();
}

export function DiffHint({ output, project, cursor, file, version, review }: {
  output: React.RefObject<HTMLElement | null>; project: number; version?: string; file?: Change;
  cursor?: { read: DiffCursor; request: Record<string, string> };
  review?: { open: (selection: HistorySelection) => void; leave: (visit: () => void) => void };
}) {
  const { openHistory, locateCommit } = useContext(CommandWorkspace)!;
  const node = useRef<HTMLSpanElement>(null);
  const [hint, show] = useState<LineBlame & { signal: AbortSignal }>();
  const path = file?.path, old = file?.old;
  useLayoutEffect(() => {
    show(undefined);
    if (!cursor || !version) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const point = await cursor.read();
        if (signal.aborted) return;
        const result = await workspaceRequest<LineBlame>(routes.git, project, {
          ...cursor.request, ...point, history: version, ...(path ? { path, old: old ?? '' } : {}),
        }, signal);
        if (signal.aborted) return;
        positionHint(output.current!, node.current!, signal);
        show({ ...result, signal });
      } catch {
        // The selected page, branch or index may already have changed.
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [cursor, project, path, old, version, output]);
  const logPage = cursor?.request.logPage;
  const graphRange = logPage !== undefined && !/^(?:f|\d)/.test(logPage);
  return <span className="diff-hint" ref={node} hidden>
    {hint && !hint.signal.aborted && version && <LineHint project={project} node={node.current!} {...hint} history={{
      version, graphRange,
      open: review?.open ?? openHistory,
      graph: oid => {
        const visit = () => locateCommit(project, version, oid, graphRange);
        if (review) review.leave(visit);
        else visit();
      },
    }} />}
  </span>;
}
