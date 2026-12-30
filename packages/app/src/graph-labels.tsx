import { useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useLocale } from '@twist/i18n';
import { summary } from './service-summary';

export function GraphLabels({ children }: { children: ReactElement[] }) {
  const { t } = useLocale();
  const strip = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [limit, setLimit] = useState(children.length);
  const count = Math.max(0, children.length - limit);
  useLayoutEffect(() => {
    if (!count && panel.current?.matches(':popover-open')) panel.current.hidePopover();
  }, [count]);
  useLayoutEffect(() => {
    if (children.length < 2) return;
    const node = strip.current!;
    const trigger = more.current!;
    const items = [...node.firstElementChild!.children];
    function fit() {
      const style = getComputedStyle(node);
      const available = node.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const gap = parseFloat(style.columnGap);
      const reserve = trigger.getBoundingClientRect().width + gap;
      let end = 0, visible = 1;
      for (const [index, item] of items.entries()) {
        end += item.getBoundingClientRect().width;
        if (end + reserve <= available) visible = index + 1;
        end += gap;
      }
      setLimit(end - gap <= available ? items.length : visible);
    }
    fit();
    const observer = new ResizeObserver(fit);
    for (const item of [node, trigger, ...items]) observer.observe(item);
    return () => observer.disconnect();
  }, [children.length]);

  if (children.length === 1) return <div className="graph-pills no-scrollbar">{children}</div>;
  const label = t('graphMoreRefs', { count });
  return <div className="graph-pills graph-strip" ref={strip}>
    <div className="graph-visible">
      {children.map((child, index) => <span key={child.key} className="graph-label" inert={index >= limit}>{child}</span>)}
    </div>
    <div {...summary(panel)} ref={more} className="graph-more" data-visible={count > 0}>
      <button type="button" aria-label={label} aria-controls={id} className="tabular-nums"
        onFocus={() => panel.current?.showPopover()} onClick={() => panel.current?.showPopover()}>+{count}</button>
      <div ref={panel} id={id} popover="auto" className="graph-overflow popup panel custom-scrollbar"
        aria-label={label} onBeforeToggle={event => {
          if (event.newState !== 'open') return;
          const rect = more.current!.getBoundingClientRect();
          const above = rect.top > window.innerHeight / 2;
          const style = event.currentTarget.style;
          style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 408)) + 'px';
          style.top = above ? 'auto' : rect.bottom + 'px';
          style.bottom = above ? window.innerHeight - rect.top + 'px' : 'auto';
        }} onClick={event => {
          if ((event.target as Element).closest('button:enabled')) panel.current?.hidePopover();
        }}>
        {count > 0 && children}
      </div>
    </div>
  </div>;
}
