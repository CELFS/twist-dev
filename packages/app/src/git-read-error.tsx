import { GitRequestError } from '@twist/client';
import { useLocale } from '@twist/i18n';

export function GitReadError({ error }: { error: Error }) {
  const { t } = useLocale();
  const diagnostic = error instanceof GitRequestError && error.diagnostic;
  return <pre role="status" className="error custom-scrollbar max-h-32 select-text overflow-auto whitespace-pre-wrap break-words text-sm">
    {diagnostic || t(error.message)}
  </pre>;
}
