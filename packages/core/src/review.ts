import type { ReviewConfig, ReviewSettings, ReviewTarget } from '@twist/types';

export const emptyReview: ReviewSettings = {
  revision: 0, bindings: {},
  config: { sites: [], groups: [], languages: {}, defaultLanguage: '', pages: [], defaultPage: '', versions: [] },
};

export function validPreviewPath(path: string) {
  if (!/^\/(?!\/)/.test(path) || /[\\\s\x00-\x1f\x7f]/.test(path)) return false;
  const base = 'http://localhost';
  try {
    const url = new URL(path, base);
    return url.origin === base && !url.pathname.startsWith('//') &&
      !path.split(/[?#]/, 1)[0]!.split('/').some(segment => {
        const value = decodeURIComponent(segment);
        return value === '.' || value === '..' || /[\\/\x00-\x1f]/.test(value);
      });
  } catch { return false; }
}

export function previewPath(config: ReviewConfig, language: string, page: string, custom: string) {
  const path = config.pages.find(p => p.id === page)?.path ?? (page === 'custom' ? '' : '/');
  const value = path || custom;
  if (!validPreviewPath(value)) return '';
  return language && language !== config.defaultLanguage ? '/' + language + value : value;
}

type Data = Record<string, unknown>;
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('invalidReview');
}
function object(value: unknown) {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Data;
}
function list(value: unknown): unknown[] {
  check(Array.isArray(value));
  return value;
}
function text(value: unknown) {
  check(typeof value === 'string' && value.trim() && value === value.trim());
  return value;
}
function named<T>(value: unknown, parse: (row: Data) => T) {
  const ids = new Set<string>();
  return list(value).map(item => {
    const row = object(item);
    const id = text(row.id);
    check(/^[a-zA-Z][\w-]*$/.test(id) && !ids.has(id));
    ids.add(id);
    return { id, name: text(row.name), ...parse(row) };
  });
}
function refs(value: unknown, rows: { id: string }[]) {
  const ids = list(value).map(text);
  check(new Set(ids).size === ids.length && ids.every(id => rows.some(row => row.id === id)));
  return ids;
}

// Read only portable review fields. A configuration cannot register a directory or change a command.
export function parseReview(value: unknown): ReviewConfig {
  const data = object(value);
  const kinds = new Map<string, string>();
  const sites = named(data.sites, row => {
    const dir = text(row.dir);
    check(dir !== '.' && dir !== '..' && !/[/\\\x00-\x1f]/.test(dir));
    if (row.kind !== undefined) kinds.set(text(row.id), text(row.kind));
    return { dir };
  });
  const groups = named(data.groups, row => {
    check(('sites' in row) !== ('kind' in row));
    const ids = 'sites' in row ? refs(row.sites, sites) :
      sites.filter(site => kinds.get(site.id) === text(row.kind)).map(site => site.id);
    check(ids.length);
    return { sites: ids };
  });
  const languages = Object.fromEntries(Object.entries(object(data.languages)).map(([code, label]) => {
    check(/^[a-zA-Z]+(?:-[a-zA-Z0-9]+)*$/.test(code));
    return [code, text(label)];
  }));
  const defaultLanguage = data.defaultLanguage;
  check(typeof defaultLanguage === 'string' && (Object.keys(languages).length ?
    Object.hasOwn(languages, defaultLanguage) : defaultLanguage === ''));
  const pages = named(data.pages, row => {
    const path = row.path;
    check(typeof path === 'string' && (!path || validPreviewPath(path)));
    return { path };
  });
  const defaultPage = data.defaultPage;
  check(pages.filter(p => !p.path).length <= 1 && typeof defaultPage === 'string' &&
    (pages.length ? pages.some(p => p.id === defaultPage) : defaultPage === ''));
  const versions = list(data.versions === undefined ? [] : data.versions).map(item => {
    const version = object(item);
    const checks = list(version.checks).map(entry => {
      const row = object(entry);
      const targets = row.sites === undefined ? [] : refs(row.sites, sites);
      const selected = row.groups === undefined ? [] : refs(row.groups, groups);
      const links = refs(row.pages, pages);
      const points = list(row.points).map(text);
      check((targets.length || selected.length) && links.length && points.length);
      return { name: text(row.name), sites: targets, groups: selected, pages: links, points };
    });
    check(checks.length);
    return { name: text(version.name), checks, note: version.note === undefined ? undefined : text(version.note) };
  });
  return { sites, groups, languages, defaultLanguage, pages, defaultPage, versions };
}

export function importReview(files: unknown[], current: ReviewConfig) {
  const configs = files.filter(file => !Array.isArray(file));
  const versions = files.filter(Array.isArray);
  check(files.length && configs.length <= 1 && versions.length <= 1);
  const config = configs.length ? object(configs[0]) : current;
  check(!(versions.length && configs.length && 'versions' in config));
  return parseReview(versions.length ? { ...config, versions: versions[0] } : config);
}

export function reviewTargets(config: ReviewConfig, check: ReviewConfig['versions'][number]['checks'][number]) {
  return [...new Set([...check.sites, ...config.groups.filter(g => check.groups.includes(g.id)).flatMap(g => g.sites)])];
}

// Site bindings belong to the parent project. The actual preview stays on the selected worktree.
export function reviewTargetMatches(settings: ReviewSettings, scope: string, target: ReviewTarget, parent: number | null) {
  const { config, bindings } = settings;
  const { project, site, language } = target;
  const group = config.groups.find(g => scope === 'group:' + g.id);
  return (group ? group.sites.includes(site) : scope === 'project:' + project) &&
    (!site || bindings[site] === (parent ?? project)) && (!language || Object.hasOwn(config.languages, language));
}
