import type { TerminalLayout, TerminalSession } from '@twist/types';

type Selection = { selected: string; split?: string[] };
export type TerminalChoices = Record<number, Selection>;
const key = 'twist.terminals';
const valid = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{48}$/.test(id);

export function terminalLayout(value?: TerminalLayout): TerminalLayout {
  return {
    listed: value?.listed !== false,
    order: Array.isArray(value?.order) ? [...new Set(value.order.filter(valid))] : undefined,
    groups: Array.isArray(value?.groups) ? value.groups.filter(g => Array.isArray(g?.ids) &&
      g.ids.length === 2 && g.ids.every(valid) && g.ids[0] !== g.ids[1]).map(g => ({
        ids: g.ids, stacked: typeof g.stacked === 'boolean' ? g.stacked : undefined,
      })) : undefined,
    stacked: typeof value?.stacked === 'boolean' ? value.stacked : undefined,
    listWidth: value?.listWidth && Number.isSafeInteger(value.listWidth) && value.listWidth > 0 ? value.listWidth : undefined,
    ratio: value && Number.isFinite(value.ratio) && value.ratio > 0 && value.ratio < 1 ? value.ratio : 0.5,
  };
}

function selection(selected: string, split?: string[]): Selection {
  return Array.isArray(split) && split.length === 2 && split[0] !== split[1] &&
    split.includes(selected) && split.every(valid) ? { selected, split } : { selected };
}

export function rememberedTerminals() {
  const choices: TerminalChoices = {};
  let layout = terminalLayout();
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? localStorage.getItem(key) ?? '{}');
    layout = terminalLayout(data.layout);
    for (const [owner, entry] of Object.entries<Selection | string>(data.choices ?? data)) {
      if (!/^\d+$/.test(owner)) continue;
      // Older windows stored only the selected ID for each project.
      const view = typeof entry === 'string' ? { selected: entry } : entry;
      if (view && (view.selected === '' || valid(view.selected))) {
        choices[Number(owner)] = selection(view.selected, view.split);
      }
    }
  } catch {}
  return { choices, layout };
}

export function rememberTerminals(choices: TerminalChoices, layout: TerminalLayout, restore: boolean, owner: number) {
  // Never persist output, input, directories or pending service aliases.
  const saved = Object.fromEntries(Object.entries(choices).flatMap(([owner, view]) =>
    view.selected === '' || valid(view.selected) ? [[owner, selection(view.selected, view.split)]] : []));
  try {
    sessionStorage.setItem(key, JSON.stringify({ choices: saved, layout }));
    if (restore) {
      const active = saved[owner];
      localStorage.setItem(key, JSON.stringify({ choices: active ? { ...saved, 0: active } : saved, layout }));
    } else localStorage.removeItem(key);
  } catch {}
}

export function resolveTerminals(view: Selection, sessions: TerminalSession[]): Selection {
  function resolve(id: string) {
    if (!id.startsWith('service:')) return sessions.find(s => s.id === id)?.id;
    const [, project, previous] = id.split(':');
    return sessions.find(s => s.service && String(s.project) === project && s.id !== previous)?.id ?? id;
  }
  const split = view.split?.map(resolve).filter((id): id is string => !!id);
  const selected = resolve(view.selected) ?? split?.[0] ?? '';
  if (split?.length === 2 && split[0] !== split[1] && split.includes(selected)) return { selected, split };
  return { selected };
}
