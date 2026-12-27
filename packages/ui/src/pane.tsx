import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import * as Tabs from '@radix-ui/react-tabs';
import { IconButton } from './controls';

interface PaneTab {
  id: string;
  label: string;
  icon: LucideIcon;
  content: ReactNode;
}

export function Pane({ label, tabs, value, onChange, iconsOnly, tools, order, reorder }: {
  label: string; tabs: [PaneTab, ...PaneTab[]]; value?: string; onChange?: (id: string) => void;
  iconsOnly?: boolean;
  tools?: ReactNode;
  order?: string[];
  reorder?: (tabs: string[]) => void;
}) {
  const sorted = order ? [...tabs].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) : tabs;
  const drag = useRef<{ pointer: number; timer: ReturnType<typeof setTimeout>; ready: boolean } | undefined>(undefined);
  const [target, setTarget] = useState<string>();
  function cancel() {
    clearTimeout(drag.current?.timer);
    drag.current = undefined;
    setTarget(undefined);
  }
  useEffect(() => () => clearTimeout(drag.current?.timer), []);
  function move(id: string, index: number) {
    const ids = sorted.map(tab => tab.id);
    if (index < 0 || index >= ids.length || ids.indexOf(id) === index) return;
    ids.splice(ids.indexOf(id), 1);
    ids.splice(index, 0, id);
    reorder?.(ids);
  }
  function destination(node: HTMLElement, x: number) {
    const nodes = [...node.parentElement!.querySelectorAll('[role="tab"]')];
    const index = nodes.findIndex(item => item.getBoundingClientRect().right > x);
    return index === -1 ? nodes.length - 1 : index;
  }
  return (
    <Tabs.Root className="pane" defaultValue={tabs[0].id} value={value} onValueChange={onChange}>
      <div className="pane-header">
        <Tabs.List className="pane-tabs custom-scrollbar" aria-label={label}>
          {sorted.map(({ id, label, icon: Icon }, index) => iconsOnly ? (
            <Tabs.Trigger key={id} value={id} asChild>
              <IconButton label={label} className="pane-tab justify-center w-7"
                onMouseDownCapture={event => {
                  // Radix focuses the trigger during mousedown, before the browser's default focus action.
                  if (event.button === 0 && !event.ctrlKey) event.currentTarget.dataset.pointerFocus = '';
                }}
                onKeyDownCapture={event => { delete event.currentTarget.dataset.pointerFocus; }}
                onBlur={event => { delete event.currentTarget.dataset.pointerFocus; }}>
                <Icon size={16} aria-hidden />
              </IconButton>
            </Tabs.Trigger>
          ) : (
            <Tabs.Trigger key={id} value={id} className="pane-tab"
              data-drop={target === id || undefined}
              onMouseDown={e => { if (reorder) e.preventDefault(); }}
              onPointerDown={e => {
                if (!reorder || e.button || !e.isPrimary || e.ctrlKey || drag.current) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { pointer: e.pointerId, ready: false, timer: setTimeout(() => {
                  if (drag.current) { drag.current.ready = true; setTarget(id); }
                }, 320) };
              }}
              onPointerMove={e => {
                if (drag.current?.ready && drag.current.pointer === e.pointerId)
                  setTarget(sorted[destination(e.currentTarget, e.clientX)]?.id);
              }}
              onPointerUp={e => {
                if (drag.current?.pointer !== e.pointerId) return;
                const to = destination(e.currentTarget, e.clientX);
                if (drag.current.ready) move(id, to);
                else if (index === to) onChange?.(id);
                cancel();
              }}
              onPointerCancel={cancel} onLostPointerCapture={cancel}
              onClick={e => { if (reorder && e.detail === 0) onChange?.(id); }}
              onKeyDown={e => {
                if (!reorder) return;
                if (e.key === 'Escape') cancel();
                if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                  e.preventDefault();
                  move(id, index + (e.key === 'ArrowLeft' ? -1 : 1));
                }
              }}>
              <Icon size={15} aria-hidden />{label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {tools && <div className="pane-tools">{tools}</div>}
      </div>
      {tabs.map(({ id, content }) => (
        <Tabs.Content key={id} value={id} className="pane-content custom-scrollbar">{content}</Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
