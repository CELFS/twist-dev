import { Disclosure } from './disclosure';
import { ArrowDown, ArrowUp, CaseSensitive, ChevronDown, ChevronRight, Ellipsis, Regex, Replace, ReplaceAll, WholeWord } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import { IconButton } from '@twist/ui';
import type { SearchOptions } from '@twist/types';

export const defaults: Omit<SearchOptions, 'tabs'> = {
  directory: '', include: '', exclude: '', opened: false, caseSensitive: false, wholeWord: false, regex: false,
};
interface Filters {
  settings: typeof defaults;
  change: (next: typeof defaults) => void;
}

export function MatchFlags({ settings, change }: Filters) {
  const { t } = useLocale();
  return <div className="search-flags" role="group" aria-label={t('matchOptions')}>
    {([['caseSensitive', CaseSensitive], ['wholeWord', WholeWord], ['regex', Regex]] as const).map(([key, Icon]) =>
      <IconButton key={key} label={t(key)} aria-pressed={settings[key]}
        onClick={() => change({ ...settings, [key]: !settings[key] })}><Icon size={15} /></IconButton>)}
  </div>;
}

export function ToggleReplace({ settings, change }: Filters) {
  const { t } = useLocale();
  const replacing = settings.replacement !== undefined;
  return <IconButton label={t('replaceText')} aria-expanded={replacing} aria-pressed={replacing}
    onClick={() => change({ ...settings, replacement: replacing ? undefined : '' })}>
    {replacing ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
  </IconButton>;
}

export function SearchTools({ settings, change, contents, expanded, expand, filter, setFilter, count, index,
  step, preview, disabled, limited, children }: Filters & {
  children: React.ReactNode;
  contents: boolean; expanded: boolean; expand: (next: boolean) => void;
  filter: string; setFilter: (text: string) => void;
  count: number; index: number; step: (delta: number) => void;
  preview: (all: boolean) => void; disabled: boolean; limited: boolean;
}) {
  const { t } = useLocale();
  const replacing = settings.replacement !== undefined;
  return <>
    <div className="search-flags search-commands">
      {children}
      <IconButton label={t('resultFilters')} aria-expanded={expanded}
        aria-pressed={!!(settings.directory || settings.include || settings.exclude || settings.opened || filter)}
        onClick={() => expand(!expanded)}><Ellipsis size={15} /></IconButton>
      <span role="status" className="muted ml-auto truncate tabular-nums">
        {!!count && t('resultPosition', { index: index + 1, count })}
      </span>
      <IconButton label={t('previousMatch')} disabled={disabled || !count} onClick={() => step(-1)}><ArrowUp size={14} /></IconButton>
      <IconButton label={t('nextMatch')} disabled={disabled || !count} onClick={() => step(1)}><ArrowDown size={14} /></IconButton>
    </div>
    <Disclosure open={contents && replacing}><div className="search-flags">
      <input aria-label={t('replaceText')} placeholder={t('replaceText')} maxLength={500} value={settings.replacement}
        onChange={e => change({ ...settings, replacement: e.target.value })} />
      <IconButton label={t('previewSingle')} disabled={disabled || !count} onClick={() => preview(false)}><Replace size={15} /></IconButton>
      <IconButton label={t('previewAll')} disabled={disabled || !count || limited} onClick={() => preview(true)}><ReplaceAll size={15} /></IconButton>
    </div></Disclosure>
    <Disclosure open={expanded}><div className="search-filters flex flex-col gap-1">
      <label className="flex items-center gap-1"><input type="checkbox" checked={settings.opened}
        onChange={e => change({ ...settings, opened: e.target.checked })} />{t('onlyOpenFiles')}</label>
      {(['include', 'exclude', 'directory'] as const).map(key => <label key={key}>
        {key !== 'directory' && <span className="muted">{t(key === 'include' ? 'filesToInclude' : 'filesToExclude')}</span>}
        <input maxLength={300} value={settings[key]} aria-label={t('filter-' + key)} placeholder={t('filter-' + key)}
          onChange={e => change({ ...settings, [key]: e.target.value })} />
      </label>)}
      <input value={filter} maxLength={200} aria-label={t('filterHits')} placeholder={t('filterHits')}
        onChange={e => setFilter(e.target.value)} />
    </div></Disclosure>
  </>;
}
