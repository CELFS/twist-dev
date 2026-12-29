import { useLocale } from '@twist/i18n';
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { ReviewArchive } from '@twist/types';
import { useRetained } from './disclosure';

export function Section({ name, title, children, current, remember, progress }: {
  progress?: { done: number; count: number };
  name: string; title?: string; children: ReactNode; current?: boolean;
  remember?: (open: boolean) => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(!!current);
  return <details className="check-section" open={current} onToggle={e => {
    setOpen(e.currentTarget.open);
    remember?.(e.currentTarget.open);
  }}>
    <summary title={title ?? name}><ChevronDown size={14} /><span className="truncate">{name}</span>
      {progress && <small className="ml-auto flex shrink-0 items-center gap-1 tabular-nums muted"
        aria-label={t('releaseChecks', progress)}>
        {progress.done === progress.count && <Check className="accent" size={13} />}
        {progress.done} / {progress.count}
      </small>}
    </summary>
    {useRetained(open) && <div className="check-children">{children}</div>}
  </details>;
}

type Item = ReviewArchive['items'][number] & { scope: string };
type Props = {
  filter?: string; items: Item[]; current?: number; children: (item: Item, index: number) => ReactNode;
  memory?: { project?: number; version: string; expanded: Set<string> };
};

export function ReviewGroups(props: Props) {
  return <Level {...props} start={0} end={props.items.length} depth={0} />;
}

// Group adjacent rows only, keeping mixed lists and their original numbering in order.
function Level({ items, filter, start, end, depth, current, children, memory }: Props & { start: number; end: number; depth: number }) {
  const rows: ReactNode[] = [];
  for (let index = start; index < end;) {
    const item = items[index]!;
    const name = item.groupPath?.[depth];
    if (name === undefined) {
      if (!filter || filter === item.status || current === index) rows.push(children(item, index));
      index++;
      continue;
    }
    const first = index;
    do { index++; } while (index < end && items[index]!.scope === item.scope && items[index]!.groupPath?.[depth] === name);
    // The first check distinguishes separate runs of the same path.
    const key = JSON.stringify([memory?.project, memory?.version, item.scope, item.groupPath!.slice(0, depth + 1), item.id]);
    const group = items.slice(first, index);
    if (filter && !group.some((row, offset) => row.status === filter || first + offset === current)) continue;
    const done = group.filter(row => row.status === 'passed').length;
    rows.push(<Section key={key} name={name} progress={{ done, count: group.length }}
      current={memory ? memory.expanded.has(key) : current !== undefined && current >= first && current < index}
      remember={memory && (open => { if (open) memory.expanded.add(key); else memory.expanded.delete(key); })}>
      <Level items={items} filter={filter} start={first} end={index} depth={depth + 1} current={current} memory={memory}>{children}</Level>
    </Section>);
  }
  return rows;
}
