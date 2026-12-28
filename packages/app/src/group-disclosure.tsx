import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useProjectAction } from '@twist/client';
import { useLocale } from '@twist/i18n';
import type { ProjectGroup } from '@twist/types';

interface Pending {
  before: ProjectGroup[];
  sent: ProjectGroup[];
  desired: ProjectGroup[];
}

function matches(left: ProjectGroup[], right: ProjectGroup[]) {
  return left.length === right.length && left.every((g, i) =>
    g.name === right[i]?.name && g.collapsed === right[i]?.collapsed && g.ids.join() === right[i]?.ids.join());
}

export function GroupDisclosure({ groups, local, children }: {
  groups: ProjectGroup[];
  local?: (groups: ProjectGroup[]) => void;
  children: (visible: ProjectGroup[], toggle: (name: string) => void) => ReactNode;
}) {
  const { t } = useLocale();
  const { mutate, isSuccess, error } = useProjectAction();
  const [pending, setPending] = useState<Pending>();

  function submit(before: ProjectGroup[], next: ProjectGroup[]) {
    setPending({ before, sent: next, desired: next });
    mutate({ action: 'organize', before, groups: next });
  }

  // The workspace broadcast and HTTP acknowledgment may arrive in either order.
  // Coalesce successive clicks against the last confirmed group order.
  useLayoutEffect(() => {
    if (!pending) return;
    if (error || (!matches(groups, pending.before) && !matches(groups, pending.sent))) {
      setPending(undefined);
    } else if (isSuccess && matches(groups, pending.sent)) {
      if (matches(groups, pending.desired)) setPending(undefined);
      else submit(groups, pending.desired);
    }
  }, [groups, pending, isSuccess, error]);

  const visible = pending ? groups.map((group, i) => {
    const desired = pending.desired[i];
    return desired?.name === group.name ? { ...group, collapsed: desired.collapsed } : group;
  }) : groups;
  function toggle(name: string) {
    const next = visible.map(g => g.name === name ? { ...g, collapsed: !g.collapsed } : g);
    if (local) local(next);
    else if (pending) setPending({ ...pending, desired: next });
    else submit(groups, next);
  }
  return <>
    {error && <p className="error mb-3 text-sm" role="alert">{t(error.message)}</p>}
    {children(visible, toggle)}
  </>;
}
