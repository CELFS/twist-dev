import { useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import type { History } from './git-history';
import { refreshGit } from '@twist/client';

// A textarea exposes character offsets, but a soft wrap is also a line boundary.
function atEdge(input: HTMLTextAreaElement, older: boolean) {
  const { value, selectionStart: caret } = input;
  const edge = older ? 0 : value.length;
  if (caret === edge) return true;
  if ((older ? value.slice(0, caret) : value.slice(caret)).includes('\n')) return false;
  const style = getComputedStyle(input);
  const mirror = document.createElement('div');
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', pointerEvents: 'none', boxSizing: 'border-box',
    width: input.clientWidth + 'px', padding: style.padding, font: style.font,
    whiteSpace: style.whiteSpace, overflowWrap: style.overflowWrap, wordBreak: style.wordBreak,
    tabSize: style.tabSize, letterSpacing: style.letterSpacing, direction: style.direction,
  });
  const text = document.createTextNode(value + '\u200b');
  mirror.append(text);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    function top(offset: number) {
      range.setStart(text, offset);
      range.setEnd(text, offset + 1);
      return range.getBoundingClientRect().top;
    }
    return Math.abs(top(caret) - top(edge)) < parseFloat(style.lineHeight) / 2;
  } finally {
    mirror.remove();
  }
}

interface Cursor { version: string; draft: string; index: number; requested: number }

export function useCommitMessage(history: History, draft: string, edit: (value: string) => void) {
  const { id, query, version, entries, ready } = history;
  const input = useRef<HTMLTextAreaElement>(null);
  const [composing, setComposing] = useState(false);
  const [cursor, setCursor] = useState<Cursor>();
  const current = cursor?.version === version && cursor?.draft === draft ? cursor : undefined;
  const index = current?.index ?? -1;
  const value = entries[index]?.message ?? draft;
  const loading = !!current && current.requested !== index;
  const caret = useRef<'start' | 'end' | null>(null);

  // History is a preview until edited. Late pages cannot replace a changed draft.
  useLayoutEffect(() => {
    if (cursor && !current) setCursor(undefined);
    if (!current || !loading) return;
    if (!ready || query.isError) {
      setCursor({ ...current, requested: index });
      return;
    }
    if (current.requested >= entries.length) {
      if (query.isFetching || query.isPending) return;
      if (query.hasNextPage) {
        void refreshGit(id!, query.fetchNextPage({ cancelRefetch: false }));
        return;
      }
    }
    const next = Math.min(current.requested, entries.length - 1);
    if (next !== index) caret.current = next > index ? 'start' : 'end';
    setCursor({ ...current, index: next, requested: next });
  }, [cursor, current, loading, ready, query, entries, index, id]);

  useLayoutEffect(() => {
    if (!caret.current || !input.current || loading) return;
    const offset = caret.current === 'start' ? 0 : value.length;
    input.current.setSelectionRange(offset, offset);
    caret.current = null;
  }, [value, index, loading]);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const { key, currentTarget: field, nativeEvent } = event;
    const older = key === 'ArrowUp';
    if (!ready || !version || (!older && key !== 'ArrowDown') || event.defaultPrevented ||
      nativeEvent.isComposing || nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || field.selectionStart !== field.selectionEnd ||
      (!older && (current?.requested ?? -1) < 0) || !atEdge(field, older)) return;
    event.preventDefault();
    if (!query.isFetching && (!query.data || query.isFetchNextPageError)) {
      void refreshGit(id!, query.isFetchNextPageError ? query.fetchNextPage({ cancelRefetch: false }) :
        query.refetch({ cancelRefetch: false }));
    }
    setCursor(previous => {
      const active = previous?.version === version && previous.draft === draft ? previous : undefined;
      const requested = Math.max(-1, (active?.requested ?? -1) + (older ? 1 : -1));
      return { version, draft, index: active?.index ?? -1, requested };
    });
  }

  function onChange(event: ChangeEvent<HTMLTextAreaElement>) {
    setCursor(undefined);
    edit(event.currentTarget.value);
  }
  function cancelPending() {
    if (current && loading) setCursor({ ...current, requested: index });
  }
  return { value, loading, composing, props: {
    ref: input, value, onKeyDown, onChange, 'aria-busy': loading,
    onBlur: () => { cancelPending(); setComposing(false); },
    onCompositionStart: () => { cancelPending(); setComposing(true); },
    onCompositionEnd: () => setComposing(false),
  } };
}
