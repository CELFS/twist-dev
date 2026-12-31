import { createContext, useLayoutEffect, useRef, useState } from 'react';
import { FileSymlink } from 'lucide-react';
import { GitRequestError, workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { FileContent, HistorySelection } from '@twist/types';
import { IconButton } from '@twist/ui';

export interface SourceLink {
  blocked: boolean;
  request: React.RefObject<AbortController | null>;
  open: (id: number, path: string, point?: { lineNumber: number; match: string }) => void;
  fail: (reason: string, path: string, id: number) => void;
}

export const ReviewSource = createContext<SourceLink | undefined>(undefined);

export function WorktreeSource({ link, id, path, history, available, point, line }: {
  line?: number;
  link: SourceLink; id: number; path: string; history?: HistorySelection; available: boolean;
  point?: () => { lineNumber: number; match: string } | undefined;
}) {
  const { t } = useLocale();
  const [opening, spin] = useState(false);
  const active = useRef<AbortController | null>(null);
  const latest = useRef(link);
  useLayoutEffect(() => { latest.current = link; });
  useLayoutEffect(() => () => active.current?.abort(),
    [id, path, line, history?.file, history?.history, link.blocked, available]);
  async function openSource() {
    if (link.blocked || !available || active.current) return;
    link.request.current?.abort();
    const controller = active.current = link.request.current = new AbortController();
    const { signal } = controller;
    const position = line ? { lineNumber: line, match: '' } : point?.();
    spin(true);
    try {
      if (history) {
        const result = await workspaceRequest<{ sourcePath: string }>(routes.git, id, {
          action: 'viewHistorySource', history: history.history, target: history.target,
          file: history.file, logPage: history.logPage,
        }, signal);
        if (signal.aborted) return;
        if (result.sourcePath !== path || history.project !== id) throw Error('sourceUnavailable');
      }
      // Check the live checkout through the regular file reader. Never seed the editor from a patch.
      const file = await workspaceRequest<FileContent>(routes.files, id, { action: 'read', path, version: '' }, signal);
      if (line && line > file.text.split(/\r\n|\r|\n/).length) throw Error('sourceUnavailable');
      if (!signal.aborted && !latest.current.blocked) latest.current.open(id, path, position);
    } catch (err) {
      if (!signal.aborted && !(err instanceof GitRequestError)) latest.current.fail((err as Error).message, path, id);
    } finally {
      if (link.request.current === controller) link.request.current = null;
      active.current = null;
      spin(false);
    }
  }
  return <IconButton label={available ? t('openChangedFile', { path }) : t('sourceUnavailable')}
    disabled={!available || link.blocked} loading={opening} onClick={event => {
      event.stopPropagation();
      void openSource();
    }}>
    <FileSymlink size={16} aria-hidden />
  </IconButton>;
}
