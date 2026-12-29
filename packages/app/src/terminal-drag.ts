import { useRef, useState } from 'react';
import type { TerminalLayout, TerminalSession } from '@twist/types';

type Edge = 'left' | 'right' | 'top' | 'bottom';
type Drag = React.DragEvent<HTMLElement>;
type Groups = NonNullable<TerminalLayout['groups']>;

function edge(event: Drag): Edge {
  const box = event.currentTarget.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width;
  const y = (event.clientY - box.top) / box.height;
  return Math.min(x, 1 - x) < Math.min(y, 1 - y) ? x < .5 ? 'left' : 'right' : y < .5 ? 'top' : 'bottom';
}

export function useTerminalDrag(sessions: TerminalSession[], panes: TerminalSession[], groups: Groups,
  order: string[] | undefined, reorder: (ids: string[]) => void, arrange: (ids: string[], stacked?: boolean) => void) {
  const source = useRef<{ id: string; area: 'list' | 'pane' }>(undefined);
  const [preview, setPreview] = useState<Edge>();
  const [line, setLine] = useState<string>();
  const ids = panes.map(p => p.id);
  const byId = new Map(sessions.map(s => [s.id, s]));
  const pairs = [...(ids.length === 2 ? [ids] : []), ...groups.map(g => g.ids)];
  const pair = (id: string) => pairs.find(p => p.includes(id));
  const rows = new Map<string, TerminalSession>();
  for (const key of [...order ?? [], ...byId.keys()]) {
    for (const id of pair(key) ?? [key]) {
      const session = byId.get(id);
      if (session) rows.set(id, session);
    }
  }
  function end() {
    source.current = undefined;
    setPreview(undefined);
    setLine(undefined);
  }
  function drag(id: string, area: 'list' | 'pane') {
    return {
      draggable: area === 'list' || ids.length === 2,
      onDragStart(event: Drag) {
        source.current = { id, area };
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-twist-terminal', area);
      },
      onDragEnd: end,
    };
  }
  function pane(event: Drag, drop: boolean) {
    const item = source.current;
    if (item?.area !== 'pane' || ids.length !== 2 || !ids.includes(item.id)) return;
    event.preventDefault();
    const position = edge(event);
    if (!drop) return setPreview(position);
    const other = ids.find(id => id !== item.id)!;
    arrange(position === 'top' || position === 'left' ? [item.id, other] : [other, item.id],
      position === 'top' || position === 'bottom');
    end();
  }
  function move(event: Drag, target: string, drop: boolean) {
    const item = source.current;
    if (item?.area !== 'list' || !rows.has(item.id)) return;
    event.preventDefault();
    const from = pair(item.id) ?? [item.id];
    const to = pair(target) ?? [target];
    const box = event.currentTarget.getBoundingClientRect();
    const before = event.clientY < box.top + box.height / 2;
    const same = from.includes(target);
    const anchor = same ? target : before ? to[0]! : to.at(-1)!;
    if (!drop) return setLine(item.id === target ? undefined : anchor + (before ? ':before' : ':after'));
    if (same) {
      if (target !== item.id && (from[0] === item.id) !== before) {
        arrange([...from].reverse(), groups.find(g => g.ids.includes(item.id))?.stacked);
      }
    } else {
      const next = [...rows.keys()].filter(id => !from.includes(id));
      next.splice(next.indexOf(anchor) + (before ? 0 : 1), 0, ...from);
      reorder(next);
    }
    end();
  }
  return {
    rows: [...rows.values()], drag,
    host: {
      'data-drop': preview,
      onDragOver: (event: Drag) => pane(event, false),
      onDrop: (event: Drag) => pane(event, true),
      onDragLeave: (event: Drag) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPreview(undefined); },
    },
    row(id: string) {
      const members = pair(id);
      return {
        'data-group': members && (members[0] === id ? 'first' : 'last'),
        'data-insert': line?.startsWith(id + ':') ? line.split(':')[1] : undefined,
        onDragOver: (event: Drag) => move(event, id, false),
        onDrop: (event: Drag) => move(event, id, true),
        onDragLeave: (event: Drag) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setLine(undefined); },
      };
    },
  };
}
