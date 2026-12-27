import {
  Braces, CodeXml, Database, FileArchive, FileCode, FileCog, FileImage, FileText, Hash, SquareTerminal,
  type LucideIcon,
} from 'lucide-react';

const formats = new Map<string, [LucideIcon, string]>();
for (const [extensions, icon, color] of [
  ['json jsonc json5', Braces, 'yellow'],
  ['css scss sass less', Hash, 'blue'],
  ['ts mts cts', FileCode, 'blue'],
  ['js mjs cjs', FileCode, 'yellow'],
  ['html htm xml svg', CodeXml, 'orange'],
  ['vue svelte', CodeXml, 'green'],
  ['yaml yml toml ini conf lock', FileCog, 'purple'],
  ['md mdx rst', FileText, 'blue'],
  ['sh zsh bash fish ps1', SquareTerminal, 'green'],
  ['py rb go rs java kt c h cpp cs php swift', FileCode, 'orange'],
  ['sql sqlite', Database, 'purple'],
  ['png jpg jpeg gif webp ico avif', FileImage, 'purple'],
  ['zip gz tar 7z', FileArchive, 'yellow'],
] as const) {
  for (const ext of extensions.split(' ')) formats.set(ext, [icon, color]);
}

export function ChangeIcon({ name }: { name: string }) {
  const ext = name.split('.').at(-1)!.toLowerCase();
  if (ext === 'tsx' || ext === 'jsx') {
    return <svg width="14" height="14" viewBox="-12 -12 24 24" className="file-react" aria-hidden>
      <circle r="2" fill="currentColor" />
      {[0, 60, 120].map(angle => <ellipse key={angle} rx="11" ry="4.3" fill="none" stroke="currentColor"
        transform={'rotate(' + angle + ')'} />)}
    </svg>;
  }
  const [Icon, color] = formats.get(ext) ?? [FileText, 'default'];
  return <Icon size={14} className={'file-' + color} aria-hidden />;
}
