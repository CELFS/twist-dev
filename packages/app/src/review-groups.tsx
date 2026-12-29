import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ReviewArchive } from '@twist/types';
import { useRetained } from './disclosure';

export function Section({ name, title, children, current }: {
  name: string; title?: string; children: ReactNode; current?: boolean;
}) {
  const [open, setOpen] = useState(!!current);
  return <details className="check-section" open={current} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary title={title ?? name}><ChevronDown size={14} /><span className="truncate">{name}</span></summary>
    {useRetained(open) && <div className="check-children">{children}</div>}
  </details>;
}

type Item = ReviewArchive['items'][number] & { scope: string };
type Props = { items: Item[]; current?: number; children: (item: Item, index: number) => ReactNode };

export function ReviewGroups(props: Props) {
  return <Level {...props} start={0} end={props.items.length} depth={0} />;
}

// Group adjacent rows only, keeping mixed lists and their original numbering in order.
function Level({ items, start, end, depth, current, children }: Props & { start: number; end: number; depth: number }) {
  const rows: ReactNode[] = [];
  for (let index = start; index < end;) {
    const item = items[index]!;
    const name = item.groupPath?.[depth];
    if (name === undefined) {
      rows.push(children(item, index));
      index++;
      continue;
    }
    const first = index;
    do { index++; } while (index < end && items[index]!.scope === item.scope && items[index]!.groupPath?.[depth] === name);
    rows.push(<Section key={JSON.stringify([item.scope, name, item.id])} name={name}
      current={current !== undefined && current >= first && current < index}>
      <Level items={items} start={first} end={index} depth={depth + 1} current={current}>{children}</Level>
    </Section>);
  }
  return rows;
}
