import { useMemo, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { useProjectAction } from '@twist/client';
import { importReview, parseReview } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { Project, ReviewConfig, ReviewSettings } from '@twist/types';
import { Modal, SelectMenu } from '@twist/ui';

function download(config: ReviewConfig) {
  const link = document.createElement('a');
  const file = new Blob([JSON.stringify(config, null, 2) + '\n'], { type: 'application/json' });
  link.href = URL.createObjectURL(file);
  link.download = 'review.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function match(site: ReviewConfig['sites'][number], projects: Project[], initial: ReviewSettings) {
  if (initial.config.sites.some(s => s.id === site.id && s.dir === site.dir)) {
    return initial.bindings[site.id];
  }
  const candidates = projects.filter(p => p.path.split(/[\\/]/).at(-1) === site.dir);
  return candidates.length === 1 ? candidates[0]!.id : undefined;
}

export function ReviewDialog({ settings, projects, close, connected }: {
  settings: ReviewSettings; projects: Project[]; close: () => void; connected: boolean;
}) {
  const { t } = useLocale();
  const save = useProjectAction();
  const [initial] = useState(settings);
  const [source, setSource] = useState(() => JSON.stringify(settings.config, null, 2));
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const stale = connected && initial.revision !== settings.revision;
  const busy = save.isPending || loading;
  const config = useMemo(() => {
    try { return parseReview(JSON.parse(source)); }
    catch { return undefined; }
  }, [source]);
  const roots = projects.filter(p => !p.parent);
  const bindings: Record<string, number> = {};
  for (const site of config?.sites ?? []) {
    const id = mapping[site.id] ?? match(site, roots, initial);
    if (id && roots.some(p => p.id === id)) bindings[site.id] = id;
  }
  const ids = Object.values(bindings);
  const duplicate = new Set(ids).size !== ids.length;
  async function read(files: File[]) {
    if (!files.length) return;
    setLoading(true);
    save.reset();
    try {
      const values = await Promise.all(files.map(async file => JSON.parse(await file.text())));
      const next = importReview(values, config ?? initial.config);
      setSource(JSON.stringify(next, null, 2));
      setMapping({});
      setInvalid(false);
    } catch { setInvalid(true); }
    finally { setLoading(false); }
  }
  const error = !connected ? 'disconnected' : stale ? 'reviewChanged' : invalid || !config ? 'invalidReview' :
    duplicate ? 'reviewBinding' : save.error?.message;
  return (
    <Modal title={t('reviewSettings')} description={t('reviewSettingsHint')} closeLabel={t('close')}
      onDismiss={() => { if (!busy) close(); }}>
      <div className="review-form">
        <input ref={input} hidden type="file" accept=".json" multiple onChange={event => {
          void read(Array.from(event.target.files ?? []));
          event.target.value = '';
        }} />
        <div className="flex flex-wrap gap-2">
          <button className="action" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} />{t('importReview')}</button>
          <button className="action" disabled={!config || busy} onClick={() => config && download(config)}><Download size={14} />{t('exportReview')}</button>
        </div>
        <textarea className="custom-scrollbar" spellCheck={false} aria-label={t('reviewSettings')} disabled={busy}
          value={source} onChange={event => {
            setSource(event.target.value);
            setMapping({});
            setInvalid(false);
            save.reset();
          }} />
        {!!config?.sites.length && <>
          <p className="muted">{t('reviewMatch')}</p>
          {config.sites.map(site => <div className="review-map" key={site.id}>
            <span>{site.name}<small className="muted block">{site.dir}</small></span>
            <SelectMenu label={site.name} disabled={busy || !connected} value={String(bindings[site.id] ?? 0)}
              options={[{ value: '0', label: t('unlinked') }, ...roots.map(p => ({ value: String(p.id), label: p.name + ' · ' + p.path }))]}
              onChange={id => { setMapping({ ...mapping, [site.id]: Number(id) }); save.reset(); }} />
          </div>)}
        </>}
        {error && <p role="alert" className="error">{t(error)}</p>}
        <button className="action primary justify-self-end" disabled={!connected || busy || stale || !config || invalid || duplicate}
          onClick={() => config && save.mutate({ action: 'saveReview', revision: initial.revision, config, bindings },
            { onSuccess: close })}>{t('save')}</button>
      </div>
    </Modal>
  );
}
