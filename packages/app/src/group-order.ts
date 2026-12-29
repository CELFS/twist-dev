import type { ProjectGroup } from '@twist/types';

export function withGroup(groups: ProjectGroup[], name: string) {
  return groups.some(g => g.name === name) ? groups :
    [...groups.slice(0, -1), { name, collapsed: false, ids: [] }, groups.at(-1)!];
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
