import { memo, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ChevronDown, GripVertical, Pencil } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { Project, ProjectGroup } from '@twist/types';
import { IconButton, Modal } from '@twist/ui';
import { GroupDisclosure } from './group-disclosure';
import { GroupChanges, visibleChanges } from './project-changes';

type Drag = number | string;
type Edge = 'before' | 'after' | 'join';
type Edit = { name: string; before: ProjectGroup[]; trigger?: HTMLButtonElement };

const GroupRows = memo(function GroupRows({ ids, row }: {
  ids: number[]; row: (id: number) => ReactNode;
}) {
  return <>{ids.map(row)}</>;
});

export function withGroup(groups: ProjectGroup[], name: string) {
  if (groups.some(group => group.name === name)) return groups;
  return [...groups.slice(0, -1), { name, collapsed: false, ids: [] }, groups.at(-1)!];
}

export function regroup(groups: ProjectGroup[], ids: number[], name: string, target?: number, after = false) {
  return groups.map(group => {
    const next = group.ids.filter(id => !ids.includes(id));
    if (group.name !== name) return { ...group, ids: next };
    const index = target === undefined ? next.length : next.indexOf(target) + Number(after);
    next.splice(index, 0, ...ids);
    return { ...group, ids: next, collapsed: false };
  });
}

export function dropEdge(fraction: number): Edge {
  return fraction < .5 ? 'before' : 'after';
}

export function useProjectGroups(groups: ProjectGroup[], disabled: boolean, error: string,
  save: (before: ProjectGroup[], next: ProjectGroup[], done?: () => void) => void) {
  const { t } = useLocale();
  const [drag, setDrag] = useState<{ from: Drag; before: ProjectGroup[] }>();
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined);
  const [drop, setDrop] = useState<{ to: Drag; edge: Edge }>();
  const [editing, setEditing] = useState<Edit>();
  const returnFocus = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (editing) return;
    returnFocus.current?.focus({ preventScroll: true });
    returnFocus.current = null;
  }, [editing]);
  const [value, setValue] = useState('');
  const name = value.trim();
  function edit(initial = '', trigger?: HTMLButtonElement) {
    setEditing({ name: initial, before: groups, trigger });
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
      return dropEdge((event.clientY - rect.top) / rect.height);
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
  function keyboard(list: HTMLElement) {
    delete list.dataset.pointer;
    list.querySelector('.group-name[data-hovered]')?.removeAttribute('data-hovered');
  }
  function list(filter: string, local: ((groups: ProjectGroup[]) => void) | undefined, projects: Project[],
    selected: number | undefined, locate: (id: number) => void,
    render: (id: number, start: (event: DragEvent) => void) => ReactNode) {
    const byRoot = new Map<number, Project[]>();
    for (const project of projects) {
      const root = project.parent ?? project.id;
      if (!byRoot.has(root)) byRoot.set(root, []);
      byRoot.get(root)!.push(project);
    }
    const row = (id: number) => <div key={id} className="project-block" {...zone(id)}>
      {render(id, start(id))}
    </div>;
    return <div onDragEnd={clear} className="group-list"
      onPointerMoveCapture={event => {
        if (event.pointerType === 'touch') return;
        const list = event.currentTarget;
        if (!list.hasAttribute('data-pointer')) list.dataset.pointer = '';
        // Layout changes under a stationary pointer must not reveal another group's pencil.
        const { clientX: x, clientY: y } = event;
        if (pointer.current?.x === x && pointer.current.y === y) return;
        pointer.current = { x, y };
        const area = (event.target as Element).closest<HTMLElement>('.group-name');
        if (!disabled && !drag && !event.buttons && area && !area.hasAttribute('data-hovered')) area.dataset.hovered = '';
      }}
      onFocusCapture={event => {
        if (event.target.matches(':focus-visible')) keyboard(event.currentTarget);
      }}
      onKeyDownCapture={event => keyboard(event.currentTarget)}>
      {typeof drag?.from === 'string' && <div className="group-remove" onDragOver={e => e.preventDefault()} onDrop={e => {
        e.preventDefault();
        const group = drag.before.find(g => g.name === drag.from);
        if (group) save(drag.before, regroup(drag.before.filter(g => g !== group), group.ids, ''));
        clear();
      }}>{t('dissolveGroup')}</div>}
      <GroupDisclosure key={local ? 'local' : 'shared'} groups={groups} local={local}>
        {(visible, collapse) => visible.map(group => {
          const { name, collapsed, ids } = group;
          if (filter && name !== filter && !drag) return null;
          if (!name && !ids.length && !drag) return null;
          const changes = ids.flatMap(id => byRoot.get(id) ?? []).flatMap(project => {
            const counts = visibleChanges(project);
            return counts ? [{ id: project.id, name: project.name, path: project.path, counts }] : [];
          });
          function toggle() {
            collapse(name);
          }
          return <section className="project-rows" key={name}>
            {(!!name || groups.length > 1 || !!drag) && <div className="group-heading project-block" {...zone(name)}>
              {name && <span className="grip" title={t('moveGroup')} draggable={!disabled} onDragStart={start(name)}>
                <GripVertical size={14} />
              </span>}
              <div className="group-name"
                onPointerLeave={event => { delete event.currentTarget.dataset.hovered; }}
                onPointerCancel={event => { delete event.currentTarget.dataset.hovered; }}
                onClickCapture={event => { delete event.currentTarget.dataset.hovered; }}>
                <button className="group-label" title={name || t('ungrouped')} aria-expanded={!collapsed}
                  disabled={disabled || !name} onClick={toggle}>
                  <span className="truncate">{name || t('ungrouped')}</span>
                  <span className="change-group-count">{ids.length}</span>
                </button>
                {name && <IconButton label={t('renameGroup')} disabled={disabled} onClick={event => {
                  const button = event.currentTarget;
                  edit(name, event.detail === 0 ? button : button.parentElement?.querySelector<HTMLButtonElement>('.group-label') ?? undefined);
                }}>
                  <Pencil size={13} />
                </IconButton>}
              </div>
              <div className="group-end">
                <GroupChanges key={changes.map(item => item.id).join()} projects={changes} selected={selected}
                  disabled={disabled || !!drag} locate={id => {
                    if (collapsed) collapse(name);
                    locate(id);
                  }} />
                <button className="group-toggle" aria-expanded={!collapsed} aria-label={name || t('ungrouped')}
                  disabled={disabled || !name} onClick={toggle}>
                  {drop?.to === name && drop.edge === 'join' && <span className="truncate">{t('joinGroup')}</span>}
                  {name && <ChevronDown className="ml-auto shrink-0" size={14} />}
                </button>
              </div>
            </div>}
            {!collapsed && <GroupRows ids={ids} row={row} />}
          </section>;
        })}
      </GroupDisclosure>
    </div>;
  }
  const title = t(editing?.name ? 'renameGroup' : 'createGroup');
  const valid = !!name && !groups.some(g => g.name === name);
  return {
    list,
    create: () => edit(),
    modal: editing && <Modal title={title} description={t('groupName')} closeLabel={t('close')}
      onDismiss={() => {
        if (disabled) return;
        returnFocus.current = editing.trigger ?? null;
        setEditing(undefined);
      }}>
      <form className="project-form" onSubmit={e => {
        e.preventDefault();
        if (!valid || disabled) return;
        const before = editing.before;
        const next = editing.name ? before.map(g => g.name === editing.name ? { ...g, name } : g)
          : withGroup(before, name);
        save(before, next, () => setEditing(undefined));
      }}>
        <input aria-label={t('groupName')} autoFocus value={value} maxLength={80} onChange={e => setValue(e.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="action primary" disabled={!valid || disabled}>{title}</button>
      </form>
    </Modal>,
  };
}
