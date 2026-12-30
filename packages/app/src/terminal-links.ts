import type { ILink, Terminal } from '@xterm/xterm';
import { openPath, resolvePath, type ChoosePath, type TerminalWorkspace } from './terminal-paths';
import { terminalTokens, type Token } from './terminal-tokens';

declare global {
  interface Window { twistTerminalLink?: (href: string, foreground: boolean) => void }
}

export function terminalLinks(terminal: Terminal, directory: (row: number) => string, current: () => TerminalWorkspace, choose: ChoosePath) {
  const screen = terminal.element!.querySelector<HTMLElement>('.xterm-screen')!;
  const mac = navigator.platform.startsWith('Mac');
  const modified = (event: KeyboardEvent | MouseEvent) => !event.shiftKey && !event.altKey &&
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
  const listeners = new AbortController();
  const { signal } = listeners;
  let held = false;
  let focused = true;
  let hover: (ILink & { preview(): void }) | undefined;
  let probe: AbortController | undefined;
  let jump: AbortController | undefined;
  let down: { token: Token; x: number; y: number } | undefined;

  function decorate(on: boolean) {
    if (!hover?.decorations) return;
    hover.decorations.underline = on;
    hover.decorations.pointerCursor = on && held;
  }
  function clear() {
    probe?.abort();
    probe = undefined;
    decorate(false);
  }
  function leave() {
    clear();
    hover = undefined;
  }
  function cwd(token: Token) {
    return terminal.buffer.active.type === 'normal' ? directory(token.range.start.y - 1) : '';
  }
  function link(token: Token): ILink {
    const item: ILink & { preview(): void } = {
      preview,
      text: token.text, range: token.range, decorations: { underline: false, pointerCursor: false },
      // The trusted click below owns activation. xterm also calls activate on plain mouseup.
      activate() {},
      hover() {
        hover = item;
        // xterm installs the live decoration setters after hover returns.
        queueMicrotask(() => { if (hover === item && focused) preview(); });
      },
      leave,
    };
    async function preview() {
      if ('href' in token) return decorate(true);
      const request = probe = new AbortController();
      const target = await resolvePath(token.file, cwd(token), current(), request.signal);
      if (!request.signal.aborted && hover === item) decorate(!!target);
    }
    return item;
  }
  // Use visible text only. OSC 8 must not substitute a hidden target or activate on an ordinary click.
  const osc = terminal.parser.registerOscHandler(8, () => true);
  const provider = terminal.registerLinkProvider({
    provideLinks(row, done) { done(terminalTokens(terminal, row).map(link)); },
  });
  // xterm can skip leave when scrolling a link below the viewport.
  const scroll = terminal.onScroll(leave);
  function update(event: KeyboardEvent | MouseEvent) {
    const active = modified(event);
    if (active === held) return;
    held = active;
    if (!held) down = undefined;
    if (hover?.decorations) hover.decorations.pointerCursor = held && hover.decorations.underline;
  }
  function reset() {
    down = undefined;
    held = false;
    clear();
  }
  // Re-read the cell at both ends of the gesture. Output can change under a stationary pointer.
  function hit(event: MouseEvent) {
    const rect = screen.getBoundingClientRect();
    const x = Math.floor((event.clientX - rect.left) * terminal.cols / rect.width) + 1;
    const y = Math.floor((event.clientY - rect.top) * terminal.rows / rect.height) + 1;
    if (x < 1 || y < 1 || x > terminal.cols || y > terminal.rows) return;
    const row = terminal.buffer.active.viewportY + y;
    return terminalTokens(terminal, row).find(({ range: { start, end } }) =>
      (row > start.y || x >= start.x) && (row < end.y || x <= end.x));
  }
  function moved(event: MouseEvent) {
    return down && (Math.abs(down.x - event.clientX) > 3 || Math.abs(down.y - event.clientY) > 3);
  }
  screen.addEventListener('mousemove', event => {
    update(event);
    if (moved(event)) down = undefined;
  }, { capture: true, signal });
  screen.addEventListener('mousedown', event => {
    down = undefined;
    if (event.button !== 0 || !modified(event)) return;
    const token = hit(event);
    if (!token) return;
    down = { token, x: event.clientX, y: event.clientY };
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
  screen.addEventListener('click', event => {
    const start = down;
    const dragged = moved(event);
    down = undefined;
    if (!start || dragged || event.button !== 0 || !event.isTrusted || !modified(event)) return;
    const token = hit(event);
    if (!token || token.text !== start.token.text || token.range.start.y !== start.token.range.start.y ||
      token.range.start.x !== start.token.range.start.x) return;
    event.preventDefault();
    event.stopPropagation();
    jump?.abort();
    if ('href' in token) {
      if (window.twistTerminalLink) window.twistTerminalLink(token.href, current().foreground);
      else window.open(token.href, '_blank', 'noopener,noreferrer');
    } else {
      jump = new AbortController();
      void openPath(token.file, cwd(token), current, jump.signal, choose);
    }
  }, { capture: true, signal });
  screen.addEventListener('mouseleave', reset, { signal });
  window.addEventListener('keydown', update, { capture: true, signal });
  window.addEventListener('keyup', update, { capture: true, signal });
  window.addEventListener('blur', () => { focused = false; reset(); jump?.abort(); }, { signal });
  window.addEventListener('focus', () => {
    if (focused) return;
    focused = true;
    hover?.preview();
  }, { signal });
  return () => {
    reset();
    hover = undefined;
    listeners.abort();
    jump?.abort();
    scroll.dispose();
    provider.dispose();
    osc.dispose();
  };
}
