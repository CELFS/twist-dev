import {
  Braces, CodeXml, Database, FileArchive, FileCode, FileCog, FileImage, FileText, Hash, Info, SquareTerminal,
} from 'lucide-react';

function JavaScriptIcon({ className }: { className: string }) {
  return <svg width="14" height="14" viewBox="0 0 16 16" className={className} aria-hidden>
    <path fill="none" stroke="currentColor" strokeWidth="2.2"
      d="M6 2.5v7.7c0 3.6-3.8 3.9-5 1.3M14 4.7C11.9 2 8.5 3.2 9 5.7c.4 2.3 5.5 2.2 5.5 5 0 3.2-4.4 3.5-6.2.8" />
  </svg>;
}

function PythonIcon({ className }: { className: string }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" className={className} aria-hidden>
    {[0, 180].map(angle => <path key={angle} fill="currentColor" fillRule="evenodd" transform={'rotate(' + angle + ' 12 12)'}
      d="M6.5 6V4Q6.5 1 12 1t5.5 3v4.5q0 3-3 3h-5q-4 0-4 4V17H4q-3 0-3-5t3-5h8V6zM9 3a1 1 0 1 0 0 2 1 1 0 1 0 0-2" />)}
  </svg>;
}

function ReactIcon({ className }: { className: string }) {
  return <svg width="14" height="14" viewBox="-12 -12 24 24" className={className} aria-hidden>
    <circle r="2" fill="currentColor" />
    {[0, 60, 120].map(angle => <ellipse key={angle} rx="11" ry="4.3" fill="none" stroke="currentColor"
      transform={'rotate(' + angle + ')'} />)}
  </svg>;
}

const formats = new Map<string, [React.ElementType<{ size: number; className: string }>, string]>();
for (const [extensions, icon, color] of [
  ['json jsonc json5', Braces, 'yellow'],
  ['css scss sass less', Hash, 'blue'],
  ['ts mts cts', FileCode, 'blue'],
  ['js mjs cjs', JavaScriptIcon, 'yellow'],
  ['tsx jsx', ReactIcon, 'react'],
  ['html htm xml svg', CodeXml, 'orange'],
  ['vue svelte', CodeXml, 'green'],
  ['yaml yml toml ini conf lock', FileCog, 'purple'],
  ['md mdx rst', FileText, 'blue'],
  ['sh zsh bash fish ps1', SquareTerminal, 'green'],
  ['py', PythonIcon, 'blue'],
  ['rb go rs java kt c h cpp cs php swift', FileCode, 'orange'],
  ['sql sqlite', Database, 'purple'],
  ['png jpg jpeg gif webp ico avif', FileImage, 'purple'],
  ['zip gz tar 7z', FileArchive, 'yellow'],
] as const) {
  for (const ext of extensions.split(' ')) formats.set(ext, [icon, color]);
}

export function ChangeIcon({ name }: { name: string }) {
  if (/^readme(?:\.|$)/i.test(name)) return <Info size={14} className="file-blue" aria-hidden />;
  const ext = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : '';
  const [Icon, color] = formats.get(ext) ?? [FileText, 'default'];
  return <Icon size={14} className={'file-' + color} aria-hidden />;
}
