import { createContext, useContext, useRef, useState, type ReactElement } from 'react';
import { ArrowDown, Folder, FolderTree, List } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { Tooltip } from '@twist/ui';
import { ChangeIcon } from './change-icon';

export const ChangePathView = createContext<{ tree: boolean; save: (tree: boolean) => void } | null>(null);

function PathTree({ path }: { path: string }) {
  const parts = path.split('/');
  return <div className="change-path-tree">
    {parts.map((name, depth) => <div key={depth} style={{ marginInlineStart: depth * 14 }}>
      {depth === parts.length - 1 ? <ChangeIcon name={name} /> : <Folder size={14} className="muted" aria-hidden />}
      <span>{name}</span>
    </div>)}
  </div>;
}

export function ChangePathTip({ path, old, children }: { path: string; old?: string; children: ReactElement }) {
  const { t } = useLocale();
  const { tree, save } = useContext(ChangePathView)!;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, show] = useState(false);
  const label = old ? old + ' → ' + path : path;
  function leave(event: React.PointerEvent) {
    const next = event.relatedTarget;
    if (next instanceof Node && (trigger.current?.contains(next) || panel.current?.contains(next))) return;
    if (document.activeElement !== toggle.current) show(false);
  }
  return <Tooltip.Provider delayDuration={250} skipDelayDuration={0}>
    <Tooltip.Root open={open} onOpenChange={show}>
      <Tooltip.Trigger asChild ref={trigger} onPointerLeave={leave}
        onBlur={event => { if (event.relatedTarget === toggle.current) event.preventDefault(); }}
        onKeyDown={event => {
          if (open && event.key === 'Tab' && !event.shiftKey) {
            event.preventDefault();
            toggle.current?.focus();
          }
        }}>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content ref={panel} className="tip git-tip change-path-tip" side="bottom" sideOffset={6} collisionPadding={8}
          onPointerLeave={leave}
          aria-label={label} onEscapeKeyDown={event => {
            event.preventDefault();
            if (document.activeElement === toggle.current) trigger.current?.focus({ preventScroll: true });
            show(false);
          }}>
          <div className="change-path-body custom-scrollbar whitespace-pre-wrap">
            <div aria-hidden={tree}>{label}</div>
            {open && <div aria-hidden={!tree}>
              {old && <><PathTree path={old} /><ArrowDown size={14} className="accent" aria-hidden /></>}
              <PathTree path={path} />
            </div>}
          </div>
          <button ref={toggle} type="button" className="icon-button" aria-label={t(tree ? 'showPathText' : 'showPathTree')}
            onMouseDown={event => event.preventDefault()} onClick={() => save(!tree)}
            onBlur={event => { if (event.relatedTarget !== trigger.current) show(false); }}
            onKeyDown={event => {
              if (event.key !== 'Tab') return;
              if (event.shiftKey) event.preventDefault();
              trigger.current?.focus({ preventScroll: true });
            }}>
            {tree ? <List size={15} aria-hidden /> : <FolderTree size={15} aria-hidden />}
          </button>
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  </Tooltip.Provider>;
}
