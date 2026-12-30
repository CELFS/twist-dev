import { useLocale } from '@twist/i18n';
import { Tooltip } from '@twist/ui';
import { OutputCopy } from './output-copy';

export function EditorPath({ path, original, dirty, children }: {
  path: string; original?: string; dirty?: boolean; children?: React.ReactNode;
}) {
  const { t } = useLocale();
  const title = original ? original + ' → ' + path : path;
  return <span className="editor-path" key={path}>
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <span className="no-scrollbar" tabIndex={0}>{title}</span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="bottom" align="start" sideOffset={6} collisionPadding={8}
          className="tip git-tip custom-scrollbar overflow-auto whitespace-pre-wrap max-h-[var(--radix-tooltip-content-available-height)]">
          {title}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
    {dirty && <span role="img" aria-label={t('unsavedChanges')}>*</span>}
    <OutputCopy label="copyRelativePath" read={() => path} />
    {children}
  </span>;
}
