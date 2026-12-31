import { useRef, useState, type ReactElement } from 'react';
import { Tooltip } from '@twist/ui';
import { OutputCopy } from './output-copy';

export function GraphCommitTip({ subject, metadata, children }: {
  subject: string; metadata: string; children: ReactElement;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  function leave(event: React.PointerEvent) {
    const next = event.relatedTarget;
    if (next instanceof Node && (trigger.current?.contains(next) || panel.current?.contains(next))) return;
    if (!panel.current?.querySelector('button:focus')) show(false);
  }
  // A previous row's hover grace area must not suppress the next row's pointer move.
  return <Tooltip.Provider delayDuration={0}><Tooltip.Root open={open} onOpenChange={show}>
    <Tooltip.Trigger asChild ref={trigger} onPointerLeave={leave}
      onPointerMove={event => { if (event.buttons) event.preventDefault(); }}
      onBlur={event => { if (panel.current?.contains(event.relatedTarget)) event.preventDefault(); }}
      onKeyDown={event => {
        if (open && subject && event.key === 'Tab' && !event.shiftKey) {
          event.preventDefault();
          panel.current?.querySelector('button')?.focus({ preventScroll: true });
        }
      }}>{children}</Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Content ref={panel} tabIndex={-1} className="tip git-tip graph-commit-tip" onPointerLeave={leave}
        side="bottom" sideOffset={6} collisionPadding={8} aria-label={[subject, metadata].filter(Boolean).join('\n')}
        onEscapeKeyDown={event => {
          event.preventDefault();
          if (panel.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
          show(false);
        }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== trigger.current) show(false);
        }}
        onKeyDown={event => {
          if (event.key !== 'Tab') return;
          if (event.shiftKey) event.preventDefault();
          trigger.current?.focus({ preventScroll: true });
        }}>
        <div className="custom-scrollbar whitespace-pre-wrap">
          {subject && <div className="graph-subject" onDragStart={event => event.preventDefault()}
            onPointerDown={event => {
              if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
            }}>{subject}</div>}
          {metadata}
        </div>
        {subject && <OutputCopy insideTip label="copySubject" read={() => subject} />}
      </Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root></Tooltip.Provider>;
}
