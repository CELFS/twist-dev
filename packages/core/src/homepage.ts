import type { Project, ReviewSettings } from '@twist/types';

// Bare project names are also directory names. Use a conservative subset of public suffixes,
// never infer a site from a local URL, file path, package name or Git remote.
const suffixes = new Set((
  'com net org edu gov info biz name pro online site tech cloud digital studio shop store design tools agency ' +
  'dev io ai co me so si cc tv us uk eu de fr it nl es pt se no fi dk ch at be pl cz hu ua ro gr is ie ' +
  'ca au nz br ar mx cl pe in sg cn hk tw jp kr vn id my th ph pk za ae il tr ru xyz fun live space world'
).split(' '));
const generic = new Set(['com', 'net', 'org', 'co', 'edu', 'gov', 'ac']);
const reserved = /^(?:localhost|localdomain|local|internal|intranet|lan|config|settings|env|node_modules|package|tsconfig|webpack|vite|xn--.*)$/;

export function siteRoot(value: unknown, explicit = false): string | undefined {
  if (typeof value !== 'string' || value.length > 262 || /[^a-zA-Z0-9./:-]/.test(value)) return;
  const match = /^(https:\/\/)?([a-z0-9.-]+)(\/?)$/i.exec(value);
  if (!match || (!match[1] && (explicit || match[3]))) return;
  const host = match[2]!.toLowerCase();
  const labels = host.split('.');
  const suffix = labels.at(-1)!;
  if (host.length > 253 || labels.length < 2 || !(suffixes.has(suffix) || (match[1] && suffix === 'app')) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) || reserved.test(label)) ||
      !/[a-z]/.test(labels.at(-2)!) || (labels.length === 2 && suffix.length === 2 && generic.has(labels[0]!)) ||
      /(?:^|\.)(?:nip\.io|sslip\.io|localtest\.me|lvh\.me|github\.com|gitlab\.com|bitbucket\.org)$/.test(host)) return;
  return 'https://' + host + '/';
}

export function projectHomepage(project: Project, projects: Project[], review: ReviewSettings) {
  const owner = project.parent ? projects.find(p => p.id === project.parent && !p.parent) : undefined;
  const site = review.config.sites.find(item => review.bindings[item.id] === (owner?.id ?? project.id));
  return siteRoot(site?.name) ?? siteRoot(project.homepage, true) ?? siteRoot(project.name) ??
    siteRoot(owner?.homepage, true) ?? siteRoot(owner?.name);
}
