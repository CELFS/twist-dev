import { useState } from 'react';
import { useLocale } from '@twist/i18n';
import type { Layout } from '@twist/types';
import { Modal } from '@twist/ui';
import { panelKeys, visibility } from './layout';

const key = 'twist.savedLayouts';

function panels({ left, right, bottom, leftOpen, rightOpen, bottomOpen }: Layout) {
  return { left, right, bottom, leftOpen, rightOpen, bottomOpen };
}

function readLayouts() {
  const rows: { name: string; layout: Layout }[] = JSON.parse(localStorage.getItem(key) ?? '[]');
  return rows.map(({ name, layout }) => {
    if (typeof name !== 'string' || !name.trim() || !panelKeys.every(id =>
      Number.isSafeInteger(layout[id]) && layout[id] > 0 && typeof layout[visibility(id)] === 'boolean')) throw new Error();
    return { name, layout: panels(layout) };
  });
}

export function SavedLayouts({ layout, disabled, apply, close }: {
  layout: Layout; disabled: boolean; apply: (layout: Layout) => void; close: () => void;
}) {
  const { t } = useLocale();
  const [name, setName] = useState('');
  const [failed, setFailed] = useState(false);
  const [rows, setRows] = useState(() => {
    try { return readLayouts(); } catch { return undefined; }
  });
  const label = name.trim();
  const duplicate = rows?.some(item => item.name === label);
  return <Modal title={t('savedLayouts')} description={t('savedLayoutsHint')} closeLabel={t('close')} onDismiss={close}>
    <form className="workspace-options" onSubmit={event => {
      event.preventDefault();
      if (disabled || !label || !rows) return;
      try {
        const latest = readLayouts();
        if (latest.some(item => item.name === label)) return setRows(latest);
        localStorage.setItem(key, JSON.stringify([...latest, { name: label, layout: panels(layout) }]));
        close();
      } catch { setFailed(true); }
    }}>
      {!!rows?.length && <div className="flex flex-wrap gap-2">
        {rows.map(item => <button key={item.name} type="button" className="action max-w-full" disabled={disabled}
          onClick={() => { apply(item.layout); close(); }}>
          <span className="truncate" title={item.name}>{item.name}</span>
        </button>)}
      </div>}
      <label>{t('layoutName')}
        <input value={name} onChange={event => setName(event.target.value)} />
      </label>
      {duplicate && <p role="alert" className="error">{t('layoutNameTaken')}</p>}
      {(!rows || failed) && <p role="alert" className="error">{t('layoutStorageError')}</p>}
      <footer><button type="submit" className="action primary" disabled={disabled || !rows || !label || duplicate}>
        {t('saveLayout')}
      </button></footer>
    </form>
  </Modal>;
}
