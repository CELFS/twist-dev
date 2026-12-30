import { useContext, useState } from 'react';
import { Copy } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { ReviewArchive, ReviewTarget } from '@twist/types';
import { Modal } from '@twist/ui';
import { CommandWorkspace } from './context-menu';
import { copyGesture } from './copy-gesture';
import { pageTitle } from './review-results';

export type PagePath = (page: string, target?: ReviewTarget) => string;
type Props = { heading: string; items: Check[]; project?: number; pagePath: PagePath; close: () => void };
export type Check = ReviewArchive['items'][number] & { scope: string };
type Translate = ReturnType<typeof useLocale>['t'];

export function checkContent(item: Check, t: Translate) {
  const text = (value: string) => item.localized ? t(value) : value;
  const title = pageTitle(text(item.title), item.pageInfo);
  const path = item.scope === 'app' ? t(item.page) : item.page;
  const read = (location = path) => [title, text(item.note), location,
    t('reviewSteps') + ' · ' + text(item.steps), t('reviewExpected') + ' · ' + text(item.expected)].join('\n');
  return { title, path, read };
}

function versionText({ heading, items, pagePath }: Props, t: Translate, port: string, detailed: boolean) {
  const blocks = [heading];
  items.forEach((item, index) => {
    const previous = items[index - 1];
    const group = item.groupPath;
    if (group?.length && (previous?.scope !== item.scope || previous.groupPath?.length !== group.length ||
      group.some((part, depth) => part !== previous.groupPath?.[depth]))) {
      blocks.push(group.join(' / '));
    }
    const { title, path, read } = checkContent(item, t);
    const location = item.scope === 'app' ? path : 'http://localhost:' + Number(port) + pagePath(item.page, item.pageInfo);
    blocks.push((index + 1) + '. ' + (detailed ? read(location) : title + '\n' + location));
  });
  return blocks.join('\n\n');
}

export function ReviewShare(props: Props) {
  const { t } = useLocale();
  const { notify } = useContext(CommandWorkspace)!;
  const [port, setPort] = useState('3000');
  const [failed, setFailed] = useState(false);
  const web = props.items.some(item => item.scope !== 'app');
  const valid = !web || /^\d+$/.test(port) && +port > 0 && +port <= 65535;
  async function copy(detailed: boolean) {
    if (!valid) return;
    const text = versionText(props, t, port, detailed);
    try {
      if (!copyGesture(text)) await navigator.clipboard.writeText(text);
    } catch {
      setFailed(true);
      return;
    }
    props.close();
    notify('fileCopied', '', props.project);
  }
  return <Modal title={t('shareReviewVersion')} description={props.heading} closeLabel={t('close')}
    onDismiss={props.close} onOverlayClick={props.close}>
    <div className="review-form review-share">
      {web && <div>
        <label className="flex items-center gap-2">{t('port')}
          <span className="ml-auto font-mono muted">http://localhost:</span>
          <input className="review-path" inputMode="numeric" value={port} aria-invalid={!valid}
            onChange={event => setPort(event.target.value)} />
        </label>
        <p className={valid ? 'muted mt-1' : 'error mt-1'}>{t(valid ? 'reviewShareLocal' : 'reviewSharePortError')}</p>
      </div>}
      <button type="button" className="action" disabled={!valid} onClick={() => copy(false)}>
        <span>{t('reviewCopyBrief')}<small className="muted">{t(web ? 'reviewBriefLinks' : 'reviewBriefPages')}</small></span>
        <Copy size={15} aria-hidden />
      </button>
      <button type="button" className="action" disabled={!valid} onClick={() => copy(true)}>
        <span>{t('reviewCopyDetailed')}<small className="muted">{t('reviewDetailedHint')}</small></span>
        <Copy size={15} aria-hidden />
      </button>
      {failed && <p role="alert" className="error">{t('copyFailed')}</p>}
    </div>
  </Modal>;
}
