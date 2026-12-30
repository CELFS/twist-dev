import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { Copy, FileDiff, GitGraph, UserRound } from 'lucide-react';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { GraphPage, HistoryFile, HistorySelection, LineBlame } from '@twist/types';
import { Tooltip } from '@twist/ui';
import { CommandWorkspace, copyText } from './context-menu';

export interface LineActions {
  version: string;
  open: (selection: HistorySelection) => void;
  graph: (oid: string) => void;
  graphRange?: boolean;
}

// Comparisons may include commits outside HEAD. Resolve their existing graph token
// only on explicit navigation, keeping file-history access restricted to HEAD.
async function graphSelection(project: number, version: string, oid: string, signal: AbortSignal) {
  let revision: string | undefined;
  for (let page = 0; ; ) {
    const data = await workspaceRequest<GraphPage>(routes.git, project, {
      action: 'viewGraph', version, page: String(page), scan: '1',
    }, signal);
    if (revision && revision !== data.revision) throw new Error('staleGit');
    revision = data.revision;
    const index = data.entries.findIndex(item => item.oid === oid);
    if (index >= 0) return { target: data.entries[index]!.target, logPage: 'g' + (page + Math.floor(index / data.pageSize)) };
    if (!data.more || !data.entries.length) throw new Error('sourceUnavailable');
    page += data.entries.length / data.pageSize;
  }
}

export function LineHint({ project, history, node, signal, commit }: LineBlame & {
  project: number; history: LineActions; node: HTMLElement; signal: AbortSignal;
}) {
  const { t, i18n } = useLocale();
  const { notify } = useContext(CommandWorkspace)!;
  const opening = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [expanded, expand] = useState(false);
  const [placement, position] = useState<{ side: 'top' | 'bottom'; offset: number }>();
  useLayoutEffect(() => {
    if (!expanded) return;
    const output = node.closest('.editor-panel')?.querySelector('.git-diff');
    const close = () => expand(false);
    output?.addEventListener('scroll', close);
    return () => output?.removeEventListener('scroll', close);
  }, [expanded, node]);
  function showPanel(next: boolean) {
    if (!next && panel.current?.contains(document.activeElement)) return;
    expand(next);
    if (!next) return;
    const anchor = node.getBoundingClientRect();
    // A long diff line uses the toolbar. Clear the actual caret even when it is
    // several wrapped lines below the trigger.
    const row = node.closest('.diff-bar')?.parentElement?.querySelector<HTMLElement>('[data-caret]');
    if (!row || node.style.position === 'absolute') return position(undefined);
    const top = row.getBoundingClientRect().top + parseFloat(row.style.getPropertyValue('--caret-y'));
    position(top > window.innerHeight / 2 ? { side: 'top', offset: anchor.top - top + 8 } :
      { side: 'bottom', offset: top + 24 - anchor.bottom });
  }
  async function diff() {
    if (!commit || signal.aborted || opening.current) return;
    opening.current = true;
    const { oid, path, target } = commit;
    try {
      const origin = history.graphRange ? await graphSelection(project, history.version, oid, signal) : { target, logPage: 'f' + oid };
      const selection = { history: history.version, ...origin };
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
  const { author, time, oid, subject, path, line } = commit;
  const date = new Date(time);
  const short = date.toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' });
  const file = path.slice(path.lastIndexOf('/') + 1);
  const directory = path.slice(0, -file.length);
  const title = subject || oid.slice(0, 8);
  const folders = directory.split('/').filter(Boolean);
  const compact = directory.length <= 32 ? directory : folders.length > 2 ?
    folders[0] + '/…/' + folders.at(-1) + '/' : directory.slice(0, 13) + '…' + directory.slice(-16);
  return <Tooltip.Root open={expanded} onOpenChange={showPanel}>
    <Tooltip.Portal forceMount container={node}>
      <Tooltip.Trigger asChild>
        <button type="button" ref={trigger} className="line-blame" aria-expanded={expanded}
          onMouseDown={event => event.preventDefault()}
          onBlur={event => { if (panel.current?.contains(event.relatedTarget)) event.preventDefault(); }}
          onKeyDown={event => {
            if (expanded && !event.shiftKey && (event.key === 'Tab' || event.key === 'Enter')) {
              event.preventDefault();
              panel.current?.querySelector('button')?.focus();
            }
          }}>{author} · {short} · {title}</button>
      </Tooltip.Trigger>
    </Tooltip.Portal>
    <Tooltip.Portal container={node.closest<HTMLElement>('.dialog')}>
      <Tooltip.Content side={placement?.side ?? 'bottom'} align="start" sideOffset={placement?.offset ?? 6} collisionPadding={8} aria-label={title}
        ref={panel} className="tip commit-tip custom-scrollbar"
        onMouseDown={event => event.preventDefault()}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) expand(false); }}
        onKeyDown={event => {
          if (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey &&
            event.target === panel.current?.querySelector('button'))) {
            event.preventDefault();
            event.stopPropagation();
            trigger.current?.focus({ preventScroll: true });
            if (event.key === 'Escape') expand(false);
          }
        }}>
        <strong>{title}</strong>
        <div className="commit-author"><UserRound size={13} aria-hidden />{author}
          <time className="muted" dateTime={date.toISOString()}>{date.toLocaleString(i18n.language)}</time>
        </div>
        <div className="commit-origin">
          <button type="button" title={t('copyFullHash')} aria-label={t('copyFullHash')}
            onClick={() => void copyText(oid, notify, project)}><code>{oid.slice(0, 8)}</code><Copy size={13} aria-hidden /></button>
          <span title={path + ':' + line} className="commit-file" tabIndex={directory ? 0 : undefined}>
            <b>{file}:{line}</b>
            {directory && <span className="muted" data-path={directory}>{compact}</span>}
          </span>
        </div>
        <div className="commit-links">
          <button type="button" onClick={diff}><FileDiff size={14} aria-hidden />{t('lineCommitDiff')}</button>
          <button type="button" onClick={() => history.graph(oid)}><GitGraph size={14} aria-hidden />{t('lineCommitGraph')}</button>
        </div>
      </Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
