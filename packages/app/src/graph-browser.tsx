import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlignJustify, ChevronRight, Cloud, Folder, GitBranch, ListTree, Tag } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { GraphBranch, GraphPage } from '@twist/types';
import { IconButton, ResizeHandle, SelectMenu } from '@twist/ui';

interface Filter {
  scope: string;
  branches: GraphBranch[];
  disabled: boolean;
  change: (scope: string) => void;
}

interface Group { folders: Map<string, Group>; refs: GraphBranch[] }

export function branchTree(branches: GraphBranch[]) {
  const group = (): Group => ({ folders: new Map(), refs: [] });
  const root = group();
  for (const branch of branches) {
    let parent = root;
    for (const part of branch.name.split('/').slice(0, -1)) {
      if (!parent.folders.has(part)) parent.folders.set(part, group());
      parent = parent.folders.get(part)!;
    }
    parent.refs.push(branch);
  }
  return root;
}

export function BranchTree({ scope, branches, disabled, change, jump, checkout, bindMenu, width, resize, closed, setClosed }: Filter & {
  closed: Set<string>; setClosed: React.Dispatch<React.SetStateAction<Set<string>>>;
  bindMenu: (branch: GraphBranch) => Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onContextMenu' | 'onKeyDown'>;
  checkout: (branch: GraphBranch) => void;
  jump: (oid: string) => void; width?: number; resize: (width: number) => void;
}) {
  const id = useId();
  const pane = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLElement>(null);
  const [query, search] = useState('');
  const needle = query.trim().toLowerCase();
  const centered = useRef(false);
  useLayoutEffect(() => {
    const list = tree.current;
    if (centered.current || needle || !list || disabled || !branches.length) return;
    const head = branches.find(branch => branch.current);
    if (!head) return;
    const path = 'heads/' + head.name;
    const keep = (folder: string) => !path.startsWith(folder + '/');
    if ([...closed].some(folder => !keep(folder))) {
      setClosed(previous => new Set([...previous].filter(keep)));
      return;
    }
    const current = list.querySelector<HTMLElement>('[data-current="true"]');
    if (!current || !current.offsetHeight || !list.clientHeight) return;
    centered.current = true;
    list.scrollTop += current.getBoundingClientRect().top - list.getBoundingClientRect().top
      + (current.offsetHeight - list.clientHeight) / 2;
  }, [branches, disabled, closed, setClosed, needle]);
  const [total, measure] = useState(0);
  const [preview, show] = useState<number | null>(null);
  useLayoutEffect(() => {
    const browser = pane.current!.parentElement!;
    const update = () => measure(browser.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(browser);
    return () => observer.disconnect();
  }, []);
  const min = 126;
  const max = Math.max(min, total - min);
  const value = Math.min(max, preview ?? width ?? Math.max(min, Math.min(224, Math.round(total * 0.2))));
  const { t } = useLocale();
  const [local, remote] = useMemo(() => {
    const items = needle ? branches.filter(branch => branch.name.toLowerCase().includes(needle)) : branches;
    return [branchTree(items.filter(b => b.local)), branchTree(items.filter(b => !b.local))] as const;
  }, [branches, needle]);
  const empty = (group: Group) => !group.folders.size && !group.refs.length;
  function hint(branch: GraphBranch) {
    return branch.name + '\n' + t(branch.current ? 'jumpWithoutCheckout' : 'graphBranchGesture');
  }
  function folder(group: Group, path: string, name: string, Icon: typeof Folder): ReactNode {
    if (needle && empty(group)) return null;
    return <details key={path} open={!!needle || !closed.has(path)}>
      <summary title={name} aria-disabled={!!needle} onClick={event => {
        event.preventDefault();
        if (needle) return;
        setClosed(previous => {
          const next = new Set(previous);
          if (!next.delete(path)) next.add(path);
          return next;
        });
      }}>
        <ChevronRight size={12} /><Icon size={13} aria-hidden /><span className="truncate">{name}</span>
      </summary>
      {[...group.folders].map(([part, child]) => folder(child, path + '/' + part, part, Folder))}
      {group.refs.map(branch => <button key={branch.refId} type="button" disabled={disabled} aria-label={hint(branch)} {...bindMenu(branch)}
        aria-current={branch.current} data-current={branch.current} onClick={event => {
          if (event.detail <= 1) jump(branch.oid);
        }} onDoubleClick={() => { if (!branch.current) checkout(branch); }}>
        {branch.current ? <span className="grid w-[13px] shrink-0 place-items-center" aria-hidden>
          <span className="size-2 rounded-full bg-[var(--accent)]" />
        </span> : branch.local ? <GitBranch size={13} /> : <Cloud size={13} />}
        <span className="truncate">{branch.name.split('/').at(-1)}</span>
        {branch.sync?.ahead ? <small>{branch.sync.ahead}↑</small> : null}
        {branch.sync?.behind ? <small>{branch.sync.behind}↓</small> : null}
      </button>)}
    </details>;
  }
  return <div ref={pane} className="graph-tree-pane" style={{ width: value }}>
    <ResizeHandle label={t('resize', { panel: t('graphTree') })} axis="x" reverse={false} target={id}
      min={min} max={max} value={value} disabled={max === min} onPreview={show} onCommit={resize} />
    <input type="search" aria-label={t('findBranch')} placeholder={t('findBranch')} value={query}
      onChange={event => {
        search(event.target.value);
        if (tree.current) tree.current.scrollTop = 0;
      }} />
    <nav ref={tree} id={id} className="graph-tree custom-scrollbar" aria-label={t('graphTree')}>
      <button type="button" aria-pressed={scope.length === 2} disabled={disabled}
        onClick={() => change(scope.slice(0, 2))}>{t('graphAll')}</button>
      {folder(local, 'heads', t('graphLocal'), GitBranch)}
      {scope[1] === 'a' && folder(remote, 'remotes', t('graphRemote'), Cloud)}
      {needle && empty(local) && (scope[1] !== 'a' || empty(remote)) && <p role="status" className="muted">{t('noMatches')}</p>}
    </nav>
  </div>;
}

export function GraphTools({ scope, branches, disabled, change, tags, tree, toggleTree, compact, toggleCompact, jump, pending }: Filter & {
  tags: GraphPage['tags']; tree: boolean; toggleTree: () => void; compact: boolean; toggleCompact: () => void;
  jump: (oid: string) => void; pending: boolean;
}) {
  const { t } = useLocale();
  const remote = scope[1] === 'a';
  const branch = branches.find(item => item.refId === scope.slice(2));
  const refs = branches.map(item => ({ value: item.refId, label: item.name,
    leading: item.local ? <GitBranch size={13} /> : <Cloud size={13} /> }));
  const targets = [...refs, ...tags.map(tag => ({ value: 'tag/' + tag.name, label: tag.name, leading: <Tag size={13} /> }))];
  return <div className="graph-tools">
    <IconButton label={t('graphTree')} aria-pressed={tree} onClick={toggleTree}><ListTree size={15} /></IconButton>
    <SelectMenu label={t('graphFilter')} value={branch?.refId ?? ''} disabled={disabled}
      search={{ label: t('findBranch'), empty: t('noMatches') }}
      options={[{ value: '', label: t('graphAll') }, ...refs]} onChange={value => change(scope.slice(0, 2) + value)} />
    <IconButton label={t(remote ? 'graphHideRemote' : 'graphShowRemote')} aria-pressed={remote} disabled={disabled}
      onClick={() => change(scope[0]! + (remote ? 'l' : 'a') + (branch?.local ? branch.refId : ''))}><Cloud size={15} /></IconButton>
    <SelectMenu label={t('graphOrder')} value={scope[0]!} disabled={disabled}
      options={[{ value: 't', label: t('graphTopo') }, { value: 'd', label: t('graphDateOrder') }]}
      onChange={value => change(value + scope.slice(1))} />
    <IconButton label={t('graphCompact')} aria-pressed={compact} onClick={toggleCompact}><AlignJustify size={15} /></IconButton>
    <SelectMenu label={t('graphJump')} value={pending ? t('loading') : t('graphJump')} options={targets}
      search={{ label: t('search'), empty: t('noMatches') }}
      disabled={disabled || pending || !targets.length} onChange={value => {
        const target = value.startsWith('tag/') ? tags.find(tag => tag.name === value.slice(4)) :
          branches.find(item => item.refId === value);
        if (target) jump(target.oid);
      }} />
  </div>;
}

const columns = [
  ['graphColumn', 52, 32], ['graphDescription', 196, 96], ['graphHash', 76, 48],
  ['graphAuthor', 76, 48], ['graphDate', 136, 70],
] as const;

export function GraphTable({ children, sizes, resize, revision }: {
  revision?: string;
  sizes: Record<string, number>; resize: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  children: (graphWidth: number, fitLabels: React.RefCallback<HTMLDivElement>) => ReactNode }) {
  const { t } = useLocale();
  const id = useId();
  const outer = useRef<HTMLDivElement>(null);
  const [width, measure] = useState(0);
  // Keep the widest label row for this revision as virtualized rows leave the viewport.
  const [labels, setLabels] = useState<{ revision?: string; width: number }>();
  const fitLabels = useMemo<React.RefCallback<HTMLDivElement>>(() => {
    let observer: ResizeObserver;
    return node => {
      if (!node) return;
      observer ??= new ResizeObserver(entries => {
        const width = Math.ceil(Math.max(...entries.map(entry => entry.borderBoxSize[0]!.inlineSize)));
        setLabels(old => old && old.revision === revision && old.width >= width ? old : { revision, width });
      });
      observer.observe(node);
      return () => observer.unobserve(node);
    };
  }, [revision]);
  const [preview, show] = useState<{ key: string; width: number }>();
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => measure(entry!.contentRect.width));
    observer.observe(outer.current!);
    return () => observer.disconnect();
  }, []);
  const widths = columns.map(([key, initial]) => preview?.key === key ? preview.width : sizes[key] ?? initial);
  const bookmark = 30;
  const base = columns.reduce((sum, [, initial]) => sum + initial, bookmark);
  const automatic = !sizes.graphDescription && preview?.key !== 'graphDescription';
  const fitWidth = columns[1][2] + (labels && labels.revision === revision ? labels.width : 0);
  const descriptionMin = Math.min(192, fitWidth);
  widths[1] = automatic ? Math.max(fitWidth, widths[1]! + Math.max(0, width - base))
    : Math.max(descriptionMin, widths[1]!);
  const total = widths.reduce((a, b) => a + b, bookmark);
  return <div ref={outer} className="graph-table custom-scrollbar">
    <div id={id} className="graph-sheet" data-sized-description={!automatic || undefined} style={{ width: Math.max(total, width),
      '--graph-columns': widths.map(n => n + 'px').join(' ') + ' ' + bookmark + 'px' } as React.CSSProperties}>
      <div className="graph-columns">
        {columns.map(([key, , min], i) => <div key={key}>
          <span className="truncate">{t(key)}</span>
          <ResizeHandle label={t('resize', { panel: t(key) })} axis="x" reverse={false} target={id}
            min={key === 'graphDescription' ? descriptionMin : min} max={Math.max(1600, width, sizes[key] ?? 0, widths[i]!)}
            value={widths[i]!} disabled={false}
            onPreview={size => show(size === null ? undefined : { key, width: size })}
            onCommit={size => resize(values => ({ ...values, [key]: size }))} />
        </div>)}
      </div>
      {children(widths[0]!, fitLabels)}
    </div>
  </div>;
}
