import { createContext, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ListChecks, RefreshCw, X } from 'lucide-react';
import { watchProject, workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { FileResults, Project, SearchCursor } from '@twist/types';
import { IconButton } from '@twist/ui';
import type { FileTab } from './file-tabs';
import type { OpenDefinition } from './navigation';
import { serveScripts } from './script-channel';
import { scriptReader } from './script-reader';
import type { ScriptLocation, SymbolQuery } from './script-types';
import TypeWorker from './type-worker.ts?worker';

interface Report { checked: string[]; results: ScriptLocation[]; limited: boolean; exhausted: boolean; skipped: boolean }
interface Inspection {
  scope: string; query?: SymbolQuery; report?: Report; error?: string;
}

export const ScriptActions = createContext<{
  references: (query: SymbolQuery) => void;
  markers: (items: ScriptLocation[]) => void;
  refresh: number;
} | undefined>(undefined);

export function useScriptPanel(project: Project | undefined, tabs: FileTab[], disabled: boolean, open: OpenDefinition) {
  const { t } = useLocale();
  const [inspection, set] = useState<Inspection>();
  const [markers, publish] = useState<ScriptLocation[]>([]);
  const [refresh, recheck] = useState(0);
  const scope = JSON.stringify([project?.id, project?.path, project?.branch, project?.state === 'missing']);
  const current = inspection?.scope === scope ? inspection : undefined;
  const request = useRef<AbortController | undefined>(undefined);
  const drafts = useRef(new Map<string, string>());
  function cancel() {
    request.current?.abort();
    request.current = undefined;
  }
  function invalidate() {
    cancel();
    set(old => old && { scope: old.scope, error: 'analysisChanged' });
  }
  useLayoutEffect(() => {
    set(undefined);
    publish([]);
    return cancel;
  }, [scope]);
  useLayoutEffect(() => {
    if (!current || !project) return;
    return watchProject(project.id, invalidate);
  }, [scope, !!current]);
  useLayoutEffect(() => {
    if (!current || current.error) return;
    const before = drafts.current;
    const changed = tabs.filter(tab => tab.project === project?.id && tab.draft.current);
    if (changed.length !== before.size || changed.some(tab => before.get(tab.path) !== tab.draft.current!.text))
      invalidate();
  });
  async function run(query?: SymbolQuery) {
    if (!project || disabled || project.state === 'missing') return;
    cancel();
    const active = request.current = new AbortController();
    const { signal } = active;
    const local = tabs.filter(tab => tab.project === project.id);
    drafts.current = new Map(local.flatMap(tab => tab.draft.current ? [[tab.path, tab.draft.current.text]] : []));
    set({ scope, query });
    recheck(value => value + 1);
    const read = scriptReader(project.id, local, signal, 'readScript');
    function fail() {
      if (!signal.aborted) set({ scope, query, error: 'analysisFailed' });
      active.abort();
    }
    try {
      // Keep search pages sequential and combine their paths before creating the semantic program.
      const paths = new Set(local.filter(tab => !tab.closed && /\.[cm]?[jt]sx?$/i.test(tab.path)).map(tab => tab.path));
      let cursor: SearchCursor | undefined;
      let limited = false;
      do {
        const index: FileResults = await workspaceRequest<FileResults>(routes.search, project.id, {
          action: 'names', query: '.', recent: '[]', options: JSON.stringify({
            directory: '', include: '*.ts,*.tsx,*.js,*.jsx,*.mts,*.cts,*.mjs,*.cjs', exclude: '',
            opened: false, caseSensitive: false, regex: false, wholeWord: false, tabs: [], cursor,
          }),
        }, signal);
        if (signal.aborted) return;
        for (const item of index.matches) paths.add(item.path);
        limited = index.limited;
        cursor = index.next;
      } while (cursor && !limited);
      const worker = new TypeWorker();
      signal.addEventListener('abort', () => worker.terminate(), { once: true });
      const port = serveScripts(read, signal);
      worker.onerror = fail;
      worker.onmessage = ({ data }: MessageEvent<Report | null>) => {
        if (signal.aborted) return;
        if (!data) return fail();
        const skipped = data.checked.length !== paths.size;
        set({ scope, query, report: { ...data, limited, skipped } });
        active.abort();
      };
      worker.postMessage({ paths: [...paths], query, port }, [port]);
    } catch { fail(); }
  }
  function close() { cancel(); set(undefined); }
  return {
    actions: { references: run, markers: publish, refresh },
    tracking: !!current,
    button: project && <button type="button" className="status-action shrink-0" title={t('projectProblems')}
      aria-label={t('projectProblems')} aria-pressed={!!current && !current.query} disabled={disabled || project.state === 'missing'}
      onClick={() => current && !current.query ? close() : void run()}><ListChecks size={15} /></button>,
    panel: project && current && <ScriptPanel project={project} inspection={current} markers={markers}
      disabled={disabled} open={open} refresh={() => void run(current.query)} close={close} />,
  };
}

function ScriptPanel({ project, inspection, markers, disabled, open, refresh, close }: {
  project: Project; inspection: Inspection; markers: ScriptLocation[]; disabled: boolean;
  open: OpenDefinition; refresh: () => void; close: () => void;
}) {
  const { t } = useLocale();
  const { query, report, error } = inspection;
  const [selected, select] = useState<ScriptLocation>();
  const list = useRef<HTMLDivElement>(null);
  const rows = report ? report.results.concat(query ? [] : markers).sort((a, b) =>
    a.path.localeCompare(b.path) || a.lineNumber - b.lineNumber || a.column - b.column) : [];
  const index = selected ? rows.indexOf(selected) : -1;
  function go(row: ScriptLocation) {
    select(row);
    open(row.path, { lineNumber: row.lineNumber, column: row.column });
  }
  useLayoutEffect(() => {
    if (index >= 0) list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  const title = t(query ? 'findReferences' : 'projectProblems');
  return <section className="script-panel custom-scrollbar" aria-label={title}>
    <div className="flex flex-wrap items-center gap-1">
      <strong className="min-w-0 flex-1 break-all" title={project.path}>{title} · {project.name} {report && '· ' + rows.length}</strong>
      <IconButton label={t('analysisPrevious')} disabled={disabled || !rows.length}
        onClick={() => go(rows[index <= 0 ? rows.length - 1 : index - 1]!)}><ArrowUp size={14} /></IconButton>
      <IconButton label={t('analysisNext')} disabled={disabled || !rows.length}
        onClick={() => go(rows[(index + 1) % rows.length]!)}><ArrowDown size={14} /></IconButton>
      <IconButton label={t('refresh')} disabled={disabled} onClick={refresh}><RefreshCw size={14} /></IconButton>
      <IconButton label={t('close')} onClick={close}><X size={14} /></IconButton>
    </div>
    {report ? <details>
      <summary className="muted cursor-pointer">{t('analysisScope', { count: report.checked.length })}
        {' '}{t(query ? 'referenceScope' : 'problemScope')} {report.limited && t('analysisLimited')}
        {report.exhausted && t('analysisBudget')} {report.skipped && !report.exhausted && t('analysisSkipped')}</summary>
      <div className="whitespace-pre-wrap break-all">{report.checked.join('\n')}</div>
    </details> : <p role="status">{t(error ?? 'loading')}</p>}
    <div ref={list}>{rows.map(({ path, lineNumber, column, issue }, i) =>
      <button type="button" key={i} aria-current={i === index} disabled={disabled} onClick={() => go(rows[i]!)}>
        {path}:{lineNumber}:{column}
        {issue && <> <span className={issue.warning ? 'warning' : 'error'}>{t(issue.warning ? 'analysisWarning' : 'analysisError')}</span>
          {' '}{issue.source} {issue.code} · {issue.message}</>}
      </button>)}</div>
  </section>;
}
