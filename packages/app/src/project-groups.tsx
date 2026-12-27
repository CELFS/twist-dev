import { useState, type DragEvent, type ReactNode } from 'react';
import { ChevronDown, FolderPlus, GripVertical, Pencil } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { ProjectGroup } from '@twist/types';
import { IconButton, Modal } from '@twist/ui';

type Drag = number | string;
type Edge = 'before' | 'after' | 'pair' | 'join';
type Edit = { name: string; pair?: number[]; before: ProjectGroup[] };

export function regroup(groups: ProjectGroup[], ids: number[], name: string, target?: number, after = false) {
  return groups.map(group => {
    const next = group.ids.filter(id => !ids.includes(id));
    if (group.name !== name) return { ...group, ids: next };
    const index = target === undefined ? next.length : next.indexOf(target) + Number(after);
    next.splice(index, 0, ...ids);
    return { ...group, ids: next, collapsed: false };
  });
}

export function dropEdge(fraction: number, pairing: boolean): Edge {
  if (pairing && fraction > .25 && fraction < .75) return 'pair';
  return fraction < .5 ? 'before' : 'after';
}

export function useProjectGroups(groups: ProjectGroup[], disabled: boolean, error: string,
  save: (before: ProjectGroup[], next: ProjectGroup[], done?: () => void) => void) {
  const { t } = useLocale();
  const [drag, setDrag] = useState<{ from: Drag; before: ProjectGroup[] }>();
  const [drop, setDrop] = useState<{ to: Drag; edge: Edge }>();
  const [editing, setEditing] = useState<Edit>();
  const [value, setValue] = useState('');
  const name = value.trim();
  function edit(initial = '', pair?: number[]) {
    setEditing({ name: initial, pair, before: drag?.before ?? groups });
    setValue(initial);
  }
  function clear() { setDrag(undefined); setDrop(undefined); }
  function start(from: Drag) {
    return (event: DragEvent) => {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-twist-project', JSON.stringify(from));
      setDrag({ from, before: groups });
    };
  }
  function zone(to: Drag) {
    const from = drag?.from;
    if (!drag || from === to || disabled || (typeof from === 'string' && (!to || typeof to === 'number'))) return {};
    const edge = (event: DragEvent) => {
      const rect = event.currentTarget.getBoundingClientRect();
      if (typeof from === 'number' && typeof to === 'string') return 'join';
      return dropEdge((event.clientY - rect.top) / rect.height, typeof to === 'number');
    };
    return {
      'data-drop': drop?.to === to ? drop.edge : undefined,
      onDragOver(event: DragEvent) {
        event.preventDefault();
        setDrop({ to, edge: edge(event) });
      },
      onDrop(event: DragEvent) {
        event.preventDefault();
        const side = edge(event);
        const { before } = drag;
        if (typeof from === 'number') {
          if (typeof to === 'string') save(before, regroup(before, [from], to));
          else if (side === 'pair') edit('', [to, from]);
          else {
            const owner = before.find(g => g.ids.includes(to));
            if (owner) save(before, regroup(before, [from], owner.name, to, side === 'after'));
          }
        } else {
          const next = before.filter(g => g.name !== from);
          const moved = before.find(g => g.name === from);
          const index = next.findIndex(g => g.name === to);
          if (moved && index >= 0) {
            next.splice(index + Number(side === 'after'), 0, moved);
            save(before, next);
          }
        }
        clear();
      },
    };
  }
  function list(filter: string, render: (id: number, start: (event: DragEvent) => void) => ReactNode) {
    return <div onDragEnd={clear}>
      {typeof drag?.from === 'string' && <div className="group-remove" onDragOver={e => e.preventDefault()} onDrop={e => {
        e.preventDefault();
        const group = drag.before.find(g => g.name === drag.from);
        if (group) save(drag.before, regroup(drag.before.filter(g => g !== group), group.ids, ''));
        clear();
      }}>{t('dissolveGroup')}</div>}
      {groups.map(group => {
        const { name, collapsed, ids } = group;
        if (filter && name !== filter && !drag) return null;
        if (!name && !ids.length && !drag) return null;
        return <section className="project-rows" key={name}>
          {(!!name || groups.length > 1 || !!drag) && <div className="group-heading project-block" {...zone(name)}>
            {name && <span className="grip" title={t('moveGroup')} draggable={!disabled} onDragStart={start(name)}>
              <GripVertical size={14} />
            </span>}
            <button aria-expanded={!collapsed} disabled={disabled || !name} onClick={() =>
              save(groups, groups.map(g => g === group ? { ...g, collapsed: !collapsed } : g))}>
              {name && <ChevronDown size={14} />}<span className="truncate">{name || t('ungrouped')}</span>
              <span className="muted">{ids.length}</span>
            </button>
            {drop?.to === name && drop.edge === 'join' && <span className="truncate">{t('joinGroup')}</span>}
            {name && <IconButton label={t('renameGroup')} disabled={disabled} onClick={() => edit(name)}><Pencil size={13} /></IconButton>}
          </div>}
          {!collapsed && ids.map(id => <div key={id} className="project-block" {...zone(id)}>
            {render(id, start(id))}
            {drop?.to === id && drop.edge === 'pair' && <span className="group-hint">{t('pairProjects')}</span>}
          </div>)}
        </section>;
      })}
    </div>;
  }
  const title = t(editing?.name ? 'renameGroup' : 'createGroup');
  const valid = !!name && !groups.some(g => g.name === name);
  return {
    list,
    button: <IconButton label={t('createGroup')} disabled={disabled} onClick={() => edit()}><FolderPlus size={16} /></IconButton>,
    modal: editing && <Modal title={title} description={t('groupName')} closeLabel={t('close')}
      onDismiss={() => { if (!disabled) setEditing(undefined); }}>
      <form className="project-form" onSubmit={e => {
        e.preventDefault();
        if (!valid || disabled) return;
        const before = editing.before;
        const next = editing.name ? before.map(g => g.name === editing.name ? { ...g, name } : g)
          : [...before.slice(0, -1), { name, collapsed: false, ids: [] }, before.at(-1)!];
        save(before, editing.pair ? regroup(next, editing.pair, name) : next, () => setEditing(undefined));
      }}>
        <input aria-label={t('groupName')} autoFocus value={value} maxLength={80} onChange={e => setValue(e.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="action primary" disabled={!valid || disabled}>{title}</button>
      </form>
    </Modal>,
  };
}
