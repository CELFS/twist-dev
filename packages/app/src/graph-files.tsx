import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { GraphEntry, HistorySelection } from '@twist/types';
import { Modal, ResizeHandle } from '@twist/ui';
import { ChangeViewButton } from './change-files';
import { HistoryFileList, useHistoryFiles, type HistoryFileProps } from './git-history';
import { OutputCopy } from './output-copy';

export interface GraphFileState {
  selection: HistorySelection;
  tree: boolean;
  closed: Set<string>;
  height?: number;
}

export interface GraphFileView {
  saved?: GraphFileState;
  open: (state?: GraphFileState) => void;
  link: HistoryFileProps['link'];
}

export function GraphFiles({ title, saved, open, ...props }: GraphFileView & Omit<HistoryFileProps, 'open'> & {
  title: string | Pick<GraphEntry, 'oid' | 'subject' | 'author'>;
}) {
  const { t } = useLocale();
  const query = useHistoryFiles(props);
  const panel = useRef<HTMLDivElement>(null);
  const [total, measure] = useState(0);
  const [height, resize] = useState(saved?.height);
  const [preview, setPreview] = useState<number | null>(null);
  const [tree, setTree] = useState(saved?.tree ?? false);
  const [closed, setClosed] = useState(() => saved?.closed ?? new Set<string>());
  const selected = saved?.selection;
  const [expanded, expand] = useState(false);
  // A preview belongs to this file list, including its comparison and history revision.
  useLayoutEffect(() => () => open(undefined), [open, props.id, props.history, props.target, props.logPage]);
  useLayoutEffect(() => {
    const body = panel.current!.parentElement!;
    const comparison = body.querySelector('.graph-comparison');
    const update = () => measure(body.clientHeight - (comparison?.clientHeight ?? 0));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(body);
    if (comparison) observer.observe(comparison);
    return () => observer.disconnect();
  }, []);
  const min = 76;
  const max = Math.max(min, total - 84);
  const value = Math.max(min, Math.min(max, preview ?? height ?? Math.round(total * 0.4)));
  useEffect(() => {
    if (max === min) setPreview(null);
  }, [max]);

  const count = query.data && t('changedFiles', { count: query.data.length });
  const heading = typeof title === 'string' ? title : <span className="graph-file-title">
    <span className="no-scrollbar" title={[title.oid.slice(0, 8), title.subject, title.author].join(' · ')}>
      {title.oid.slice(0, 8)} · <span className="graph-subject" onDragStart={event => event.preventDefault()}>{title.subject}</span> · {title.author}
    </span>
    {title.subject && <OutputCopy label="copySubject" read={() => title.subject} />}
  </span>;
  const toggle = <ChangeViewButton tree={tree} setTree={next => {
    if (next && selected) setClosed(new Set([...closed].filter(path => !selected.path.startsWith(path + '/'))));
    setTree(next);
  }} />;
  const list = <div className="graph-file-list custom-scrollbar">
    <HistoryFileList {...props} query={query} tree={tree} folders={{ closed, setClosed }} selected={selected}
      open={selection => {
        expand(false);
        open({ selection, height, tree, closed });
      }} />
  </div>;
  return <div className="graph-files" id="graph-files" ref={panel} style={{ height: value }}>
    <ResizeHandle label={t('resize', { panel: t('files') })} target="graph-files" axis="y" reverse
      value={value} min={min} max={max} disabled={max === min} onPreview={setPreview} onCommit={resize} />
    <div className="source-tools">
      {typeof heading === 'string' ? <span className="truncate flex-1" title={heading}>{heading}</span> : heading}
      {toggle}
      {count && <button type="button" className="icon-button" aria-label={count} aria-haspopup="dialog"
        aria-expanded={expanded} onClick={() => expand(true)}>
        <Maximize2 size={15} aria-hidden />
      </button>}
      {count && expanded && <Modal title={count} description={heading} closeLabel={t('close')} onDismiss={() => expand(false)}>
        <div className="graph-file-dialog">
          <div className="source-tools justify-end">{toggle}</div>
          {list}
        </div>
      </Modal>}
    </div>
    {list}
  </div>;
}
