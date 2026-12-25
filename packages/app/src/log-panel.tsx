import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Eraser, Search } from 'lucide-react';
import { connectStream } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { LogPosition, Project } from '@twist/types';
import { IconButton, SelectMenu } from '@twist/ui';

type Cursor = { source: string; offset: number };

export function LogPanel({ projects, selected, select, cleared, position }: {
  position: React.RefObject<LogPosition | undefined>;
  projects: Project[]; selected?: number; select: (id: number) => void; cleared: Map<number, Cursor>;
}) {
  const { t } = useLocale();
  const current = projects.find(p => p.id === selected) ?? projects.find(p => p.managed) ?? projects[0];
  if (!current) return <p className="empty">{t('noLogs')}</p>;
  return <LogView key={current.id} project={current} cleared={cleared} position={position} picker={
    <SelectMenu label={t('projects')} value={String(current.id)} onChange={value => select(Number(value))}
      options={projects.map(p => ({ value: String(p.id), label: [p.name, p.branch].filter(Boolean).join(' · ') }))} />
  } />;
}

function LogView({ project, picker, cleared, position }: {
  project: Project; picker: React.ReactNode; cleared: Map<number, Cursor>;
  position: React.RefObject<LogPosition | undefined>;
}) {
  const { t } = useLocale();
  const view = useRef<HTMLPreElement>(null);
  const cursor = useRef<Cursor>({ source: '', offset: 0 });
  const [text, setText] = useState('');
  const [initial] = useState(() => position.current?.id === project.id ? position.current : undefined);
  const [query, setQuery] = useState(initial?.query ?? '');
  const [follow, setFollow] = useState(initial?.follow ?? true);
  const restore = useRef(initial?.top);
  const [status, setStatus] = useState('connecting');
  const { id } = project;
  useEffect(() => connectStream({ kind: 'logs', project: id }, frame => {
    if (frame.type !== 'logs') return;
    const { source, offset } = frame;
    const reset = frame.reset || cursor.current.source !== source || cursor.current.offset !== offset;
    cursor.current = { source, offset: offset + frame.text.length };
    const clear = cleared.get(id);
    const skip = clear?.source === source ? Math.max(0, clear.offset - offset) : 0;
    setText(old => ((reset ? '' : old) + frame.text.slice(skip)).slice(-512 * 1024));
  }, setStatus), [id, cleared]);
  const keyword = query.toLocaleLowerCase();
  const output = keyword ? text.split('\n').filter(line => line.toLocaleLowerCase().includes(keyword)).join('\n') : text;
  useLayoutEffect(() => {
    const node = view.current;
    if (!node) return;
    if (follow) node.scrollTop = node.scrollHeight;
    else if (restore.current !== undefined && output) {
      node.scrollTop = restore.current;
      restore.current = undefined;
    }
    position.current = { id, query, follow, top: node.scrollTop };
  }, [id, output, follow, query, position]);
  return <div className="console-panel">
    <div className="console-tools log-tools">
      {picker}
      <label><Search size={14} /><input type="search" aria-label={t('searchLogs')} placeholder={t('searchLogs')}
        value={query} onChange={e => setQuery(e.target.value)} /></label>
      <IconButton label={t('followLogs')} aria-pressed={follow} onClick={() => setFollow(!follow)}>
        <ArrowDownToLine size={16} />
      </IconButton>
      <IconButton label={t('clearLogs')} onClick={() => { cleared.set(id, cursor.current); setText(''); }}>
        <Eraser size={16} />
      </IconButton>
    </div>
    {status !== 'connected' && <span className="muted px-3 text-xs" role="status">{t(status)}</span>}
    <pre ref={view} className="log-output custom-scrollbar" onScroll={e => {
      const node = e.currentTarget;
      if (position.current) position.current.top = Math.max(0, node.scrollTop);
      if (follow && node.scrollHeight - node.scrollTop - node.clientHeight > 4) setFollow(false);
    }}>{output || <span className="muted">{t(keyword ? 'noLogMatches' : project.state === 'external' ? 'externalLogs' : 'noLogs')}</span>}</pre>
  </div>;
}
