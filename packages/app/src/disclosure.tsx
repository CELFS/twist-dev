import { useLayoutEffect, useState, type ReactNode } from 'react';

// Keep lazy content mounted only through the closing transition, including when a parent is hidden.
export function useRetained(open: boolean) {
  const [mounted, mount] = useState(open);
  useLayoutEffect(() => {
    if (open || !mounted || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      mount(open);
      return;
    }
    const timer = window.setTimeout(() => mount(false), 180);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);
  return open || mounted;
}

export function Disclosure({ open, children, keep, className }: {
  open: boolean; children: ReactNode; keep?: boolean; className?: string;
}) {
  const mounted = useRetained(open);
  return <div className={'disclosure' + (className ? ' ' + className : '')} inert={!open} data-open={open}>
    {(keep || mounted) && children}
  </div>;
}
