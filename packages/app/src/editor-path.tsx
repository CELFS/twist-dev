import { useLocale } from '@twist/i18n';
import { OutputCopy } from './output-copy';

export function EditorPath({ path, original, dirty }: { path: string; original?: string; dirty?: boolean }) {
  const { t } = useLocale();
  const title = original ? original + ' → ' + path : path;
  return <span className="editor-path" key={path}>
    <span className="no-scrollbar" title={title} tabIndex={0}>{title}</span>
    {dirty && <span role="img" aria-label={t('unsavedChanges')}>*</span>}
    <OutputCopy label="copyRelativePath" read={() => path} />
  </span>;
}
