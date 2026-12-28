import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, GitBranch } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { LocalBranch, Project } from '@twist/types';

type Branches = Map<string, LocalBranch | Branches>;

function paths(items: LocalBranch[]) {
  const root: Branches = new Map();
  for (const item of items) {
    const parts = item.name.split('/');
    const leaf = parts.pop()!;
    let parent = root;
    for (const part of parts) {
      const found = parent.get(part);
      const children: Branches = found instanceof Map ? found : new Map();
      parent.set(part, children);
      parent = children;
    }
    parent.set(leaf, item);
  }
  return root;
}

export function BranchTree({ items, current, target, choose, filtering, blocked, links, jump }: {
  filtering: boolean; blocked: boolean; links: Map<string, Project>; jump?: (id: number) => void;
  items: LocalBranch[]; current: string; target?: LocalBranch; choose: (item: LocalBranch) => void;
}) {
  const { t } = useLocale();
  const tree = useMemo(() => paths(items), [items]);
  const [expanded, setExpanded] = useState(() => {
    const parts = current.split('/');
    return new Set(parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/')));
  });
  const selected = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [current]);

  function rows(nodes: Branches, prefix = '', depth = 0): ReactNode {
    return [...nodes.keys()].sort().map(name => {
      const node = nodes.get(name)!;
      const path = prefix + name;
      const style = { paddingInlineStart: 8 + Math.min(depth * 16, 120) };
      const className = 'menu-item w-full text-left enabled:hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]';
      if (node instanceof Map) {
        const open = filtering || expanded.has(path);
        const Arrow = open ? ChevronDown : ChevronRight;
        return <div key={path}>
          <button type="button" className={className} style={style} title={path} aria-expanded={open} disabled={filtering}
            onClick={() => setExpanded(old => {
              const next = new Set(old);
              if (next.has(path)) next.delete(path);
              else next.add(path);
              return next;
            })}>
            <Arrow size={14} className="shrink-0" aria-hidden /><bdi className="truncate">{name}</bdi>
          </button>
          {open && rows(node, path + '/', depth + 1)}
        </div>;
      }
      const tree = node.occupied && jump ? links.get(node.checkout ?? node.name) : undefined;
      const disabled = !tree && (blocked || node.current || node.occupied || !!node.unavailable);
      const hint = node.current ? t('branchCurrent') : tree ? t('jumpWorktree', { name: tree.name }) :
        node.occupied ? t('branchOccupied') : node.unavailable ? t('branchAmbiguous') : '';
      const label = hint ? node.name + ' · ' + hint : node.name;
      const Icon = target === node ? Check : GitBranch;
      return <button key={path} type="button" ref={node.current ? selected : undefined}
        className={className} style={style} title={label} aria-label={label} aria-current={node.current}
        aria-pressed={target === node} disabled={disabled} data-disabled={disabled || undefined}
        data-highlighted={target === node || undefined} onClick={() => { if (tree) jump?.(tree.id); else if (!disabled) choose(node); }}>
        {node.current ? <span className="grid size-3.5 shrink-0 place-items-center" aria-hidden>
          <span className="size-2 rounded-full bg-[var(--accent)]" />
        </span> : <Icon size={14} className="shrink-0" aria-hidden />}
        <bdi className="truncate">{name}</bdi>
        {hint && <span className="muted ml-auto truncate">{hint}</span>}
      </button>;
    });
  }

  return <div role="group" aria-label={t('branchTarget')} className="branch-tree custom-scrollbar my-3 h-[min(40dvh,320px)] overflow-auto"
    onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        index + (event.key === 'ArrowUp' ? -1 : 1);
      buttons[next]?.focus();
    }}>
    {items.length ? rows(tree) : <p className="empty">{t('noMatches')}</p>}
  </div>;
}
