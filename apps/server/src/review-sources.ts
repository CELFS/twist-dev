import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { validPreviewPath } from '@twist/core';
import { git, plainFile, repository } from './directories.ts';
import { safePath, sensitive } from './git/changes.mjs';
import type { PageInput } from './review-pages.ts';

interface PageRule {
  page: string;
  groupPath?: string[];
  title?: string;
  template?: string;
  risk?: string;
  files?: string[];
}

export interface ReviewSources {
  requirements?: string[];
  tasks?: string[];
  delivery?: string[];
  base?: string;
  pages?: PageRule[];
}

export async function sourceText(root: string, file: string) {
  if (typeof file !== 'string' || !safePath(file) || sensitive(file)) throw new Error('protectedFile');
  const path = join(root, file);
  if (await realpath(path) !== path) throw new Error('protectedFile');
  const text = await plainFile(path, 2 * 1024 * 1024);
  if (text.includes('\0')) throw new Error('binaryFile');
  return text;
}

function pageInput(rule: PageRule, source: string): PageInput {
  const { page, title = page, template = '', risk = '' } = rule;
  if (!validPreviewPath(page)) throw new Error('invalidPreview');
  return { page, title, template, risk, groupPath: rule.groupPath, note: '', steps: '', expected: '', sources: [source] };
}

// Only explicit local page links denote cases. Code fences, commands and other links are inert.
export function markdownPages(text: string, file: string, rules: PageRule[]) {
  const items: PageInput[] = [];
  let item: PageInput | undefined;
  let fence = '';
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    const marker = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line) fence = '';
      continue;
    }
    if (marker) { fence = marker; continue; }
    if (/^#{1,6}\s/.test(line)) {
      item = undefined;
      const link = /^#{1,6}\s+\[([^\]]+)\]\((\/[^\s]*)\)(?:\s+\|\s+(.+))?$/.exec(line);
      if (!link || !validPreviewPath(link[2]!)) continue;
      const page = link[2]!;
      const rule = rules.find(r => r.page === page && (r.risk ?? '') === (link[3] ?? ''));
      item = pageInput({ ...rule, page, title: link[1], risk: link[3] ?? rule?.risk }, file + ':' + (index + 1));
      items.push(item);
    } else if (item && line) {
      const step = /^(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
      if (step) {
        const [action, ...expected] = step[1]!.split(' => ');
        item.steps = [item.steps, action].filter(Boolean).join('\n');
        item.expected = [item.expected, expected.join(' => ')].filter(Boolean).join('\n');
      } else if (line.startsWith('> ')) item.note = [item.note, line.slice(2)].filter(Boolean).join('\n');
    }
  }
  return items;
}

export async function reviewHead(root: string) {
  await repository(root);
  return (await git(root, 'rev-parse', '--verify', 'HEAD')).trim();
}

export async function collectPages(root: string, config: ReviewSources) {
  const rules = config.pages ?? [];
  const items: PageInput[] = [];
  const gaps = new Set<string>();
  if (!config.requirements?.length) gaps.add('requirements');
  for (const file of [...config.requirements ?? [], ...config.tasks ?? [], ...config.delivery ?? []]) {
    try {
      const pages = markdownPages(await sourceText(root, file), file, rules);
      if (!pages.length) gaps.add(file);
      items.push(...pages);
    } catch { gaps.add(file); }
  }
  let commit = '';
  try {
    commit = await reviewHead(root);
    const base = config.base ?? commit;
    if (!config.base) gaps.add('base');
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)) throw new Error('invalidReview');
    await git(root, 'merge-base', '--is-ancestor', base, commit);
    const changed = await git(root, 'diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', base, '--');
    const added = await git(root, 'ls-files', '--others', '--exclude-standard', '-z');
    const files = new Set((changed + added).split('\0'));
    files.delete('');
    const matched = new Set<string>();
    for (const rule of rules) {
      const paths = rule.files?.filter(path => files.has(path) && safePath(path) && !sensitive(path));
      if (!paths?.length) continue;
      const item = pageInput(rule, paths[0]!);
      item.sources = [...new Set(paths)];
      for (const path of paths) matched.add(path);
      if (base !== commit) {
        const commits = await git(root, '--literal-pathspecs', 'log', '--no-show-signature', '--format=%H',
          '--max-count=40', base + '..' + commit, '--', ...paths);
        item.sources.push(...commits.trim().split('\n').filter(Boolean));
      }
      items.push(item);
    }
    for (const file of files) {
      if (!matched.has(file)) gaps.add(safePath(file) && !sensitive(file) ? file : 'git');
    }
  } catch { gaps.add('git'); }
  if (!items.length) gaps.add('pages');
  return { commit, items, gaps: gaps.size > 200 ? [...gaps].slice(0, 199).concat('limit') : [...gaps] };
}
