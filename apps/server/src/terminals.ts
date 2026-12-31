import { randomBytes } from 'node:crypto';
import { powershell, windows } from './platform.ts';
import { windowsJobs } from './windows-jobs.ts';
import { isAbsolute, resolve } from 'node:path';
import { constants, homedir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import type { IPty } from 'node-pty';
import pty from './pty.ts';
import { installationOutput } from './installation-output.ts';
import { terminalProcesses } from './terminal-processes.ts';
import headless from '@xterm/headless';
import serializer from '@xterm/addon-serialize';
import { terminalCommands, terminalDirectories, terminalScrollback } from '@twist/core';
import en from '../../../packages/i18n/src/en.json' with { type: 'json' };
import zh from '../../../packages/i18n/src/zh.json' with { type: 'json' };
import type { ConsoleFrame, Language, TerminalSession } from '@twist/types';
import { identity, ProjectError, run } from './directories.ts';

type Screen = Extract<ConsoleFrame, { type: 'screen' }>;
export type SavedTerminal = { info: TerminalSession; screen: Screen; identity: string };
const labels = { en, zh };
type ServiceBinding = { child: IPty; stopping(): boolean; language(): Language };
type Send = (frame: ConsoleFrame) => void;
type Size = { cols: number; rows: number };

async function stopShell(info: TerminalSession, shell: IPty, exited: () => boolean, children: Set<number>, verify: () => void) {
  if (exited()) return;
  shell.resume();
  if (windowsJobs) {
    const members = windowsJobs.members(info);
    if (members.length !== windowsJobs.count(info)) throw new ProjectError('terminalStillRunning');
    if (members.some(row => /^(git(?:-.+)?|npm|pnpm|yarn|bun|pip3?)\.exe$/i.test(row.name))) throw new ProjectError('busy');
    verify();
    windowsJobs.stop(info.id);
    for (let i = 0; i < 40 && (!exited() || windowsJobs.count(info)); i++) await wait(50);
    if (!exited() || windowsJobs.count(info)) throw new ProjectError('terminalStillRunning');
    return;
  }
  // Interactive shells can put foreground jobs in a separate process group.
  const tty = (shell as IPty & { ptsName?: string }).ptsName?.match(/^\/dev\/(ttys\d+)$/)?.[1];
  if (tty) {
    const result = await run('/bin/ps', ['-ww', '-t', tty, '-o', 'pid=,ppid=,comm='], { timeout: 1000 }).catch(() => null);
    if (exited()) return;
    const rows = result?.stdout.trim().split('\n').map(line => {
      // macOS comm includes the entire executable path, including spaces.
      const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
      if (!match) throw new ProjectError('terminalStillRunning');
      return { pid: Number(match[1]), parent: Number(match[2]), file: match[3]! };
    }) ?? [];
    if (!rows.some(row => row.pid === shell.pid && row.parent === process.pid)) throw new ProjectError('terminalStillRunning');
    const owned = new Set([shell.pid]);
    for (let size = 0; size !== owned.size;) {
      size = owned.size;
      for (const { pid, parent } of rows) if (owned.has(parent)) owned.add(pid);
    }
    for (const { pid, file } of rows) {
      if (!owned.has(pid)) continue;
      // Package managers can replace their process title or run as a Node script.
      if (/(^|\/)(git(?:-.+)?|npm|pnpm|yarn|bun|pip3?)$/.test(file) ||
        /^(?:npm|pnpm|yarn|bun)\s/.test(file)) throw new ProjectError('busy');
      if (!/(^|\/)node(?:js)?$/.test(file)) continue;
      const command = await run('/bin/ps', ['-ww', '-p', String(pid), '-o', 'args='], { timeout: 1000 }).catch(() => null);
      if (exited()) return;
      if (!command) throw new ProjectError('terminalStillRunning');
      if (/(?:^|[\/\s])(?:npm(?:-cli)?|pnpm|yarn)(?:\.[cm]?js)?(?=\s|$)/.test(command.stdout)) {
        throw new ProjectError('busy');
      }
    }
    verify();
    for (const pid of owned) {
      if (pid <= 1 || pid === shell.pid || pid === process.pid) continue;
      children.add(pid);
      try { process.kill(pid, 'SIGHUP'); } catch {}
    }
  } else throw new ProjectError('terminalStillRunning');
  if (exited()) return;
  shell.kill('SIGHUP');
  for (let attempt = 0; !exited() && attempt < 40; attempt++) await wait(50);
  if (!exited()) throw new ProjectError('terminalStillRunning');
}

function createSession(info: TerminalSession, changed: () => void, remove: (final?: Promise<Screen>) => void, service?: ServiceBinding, previous?: Screen) {
  const size = previous ? { cols: previous.cols, rows: previous.rows } : { cols: 100, rows: 24 };
  const screen = new headless.Terminal({ ...size, scrollback: terminalScrollback, allowProposedApi: true });
  const snapshot = new serializer.SerializeAddon();
  screen.loadAddon(snapshot);
  // Restore rendered cells only. The fresh shell receives no history or pending input.
  const directories = terminalDirectories(screen, previous?.text ? '' : info.path);
  const commands = terminalCommands(screen);
  const completed: NonNullable<ReturnType<typeof commands.add>>[] = [];
  if (previous?.text) screen.write(previous.text + '\x1b[0m\r\n', () => {
    directories.restore(previous.directories);
    for (const row of previous.commands ?? []) commands.add(row);
    directories.add(directories.cursor(), info.path);
  });
  let boundary: ReturnType<typeof screen.registerMarker>;
  // Restart history is shared, but each window clears its own live view.
  const cleared = new Map<string | undefined, NonNullable<typeof boundary>>();
  let prompt: ReturnType<typeof screen.registerMarker>;
  let drawnPrompt: ReturnType<typeof screen.registerMarker>;
  function clearPromptLine() {
    const start = drawnPrompt ?? prompt;
    return lineOpen && start && !start.isDisposed ? start.line : undefined;
  }
  function lineStart() {
    const buffer = screen.buffer.normal;
    let row = buffer.baseY + buffer.cursorY;
    while (row > 0 && buffer.getLine(row)?.isWrapped) row--;
    return row;
  }
  function mark(row = lineStart()) {
    const buffer = screen.buffer.normal;
    return screen.registerMarker(row - buffer.baseY - buffer.cursorY);
  }
  function clearFrom(viewer: string | undefined, start?: number) {
    cleared.get(viewer)?.dispose();
    boundary = mark(start);
    if (boundary) {
      cleared.set(viewer, boundary);
      boundary.onDispose(() => cleared.delete(viewer));
    }
    return boundary;
  }
  function visibleScreen(start?: number) {
    // Serialize from the marker, including when it is inside the visible rows.
    // Unlike a range, a scrollback offset also restores the live cursor.
    const { baseY, cursorX, cursorY } = screen.buffer.normal;
    const text = start ? snapshot.serialize({ scrollback: baseY - start }) : snapshot.serialize();
    if (start === undefined || start !== clearPromptLine() ||
      screen.buffer.active.type !== 'normal' || cursorX === screen.cols) return text;
    // A relative move back from a full last row can lose one column at the wrap margin.
    const row = baseY + cursorY - Math.max(baseY, start);
    return text + '\x1b[' + (row + 1) + ';' + (cursorX + 1) + 'H';
  }
  function history(): Screen {
    const buffer = screen.buffer.normal;
    const start = boundary && !boundary.isDisposed ? boundary.line : 0;
    const end = lineOpen ? (prompt && !prompt.isDisposed ? prompt.line : lineStart()) - 1 : buffer.baseY + buffer.cursorY;
    const text = end < start ? '' : snapshot.serialize({ range: { start, end }, excludeModes: true, excludeAltBuffer: true });
    return { type: 'screen', text, cols: screen.cols, rows: screen.rows, directories: directories.snapshot(start, end),
      commands: commands.snapshot(start, end + 1) };
  }
  const viewers = new Map<Send, { owner: string | Send; ready: boolean; size?: Size }>();
  const audience = () => new Set([...viewers.values()].map(view => view.owner)).size;
  const marker = randomBytes(16).toString('hex');
  // The host reader returns only after editing. Keep PSReadLine in charge of input,
  // and capture PowerShell success before any prompt code changes $?.
  const windowsPrompt = `
    function global:Write-TwistMarker($value) {
      [Console]::Write(([char]27).ToString() + ']633;${marker}:' + $value + [char]7)
    }
    if (Test-Path Function:PSConsoleHostReadLine) {
      $global:TwistReader = $function:PSConsoleHostReadLine
      function global:PSConsoleHostReadLine {
        $line = & $global:TwistReader
        if (![string]::IsNullOrWhiteSpace($line)) { Write-TwistMarker 'start' }
        return $line
      }
    }
    function global:prompt {
      $ok = $?
      if ($ok) { Write-TwistMarker 'end:0' } else { Write-TwistMarker 'end:1' }
      $p = $executionContext.SessionState.Path.CurrentLocation.Path
      Write-TwistMarker ('cwd:' + $p)
      Write-TwistMarker 'idle'
      'PS ' + $p + '> '
    }
  `;
  const shell = service?.child ?? (windows ? pty.spawn(powershell,
    ['-NoLogo', '-NoProfile', '-NoExit', '-EncodedCommand', Buffer.from(windowsPrompt, 'utf16le').toString('base64')],
    { ...size, cwd: info.path, name: 'xterm-256color' }) : pty.spawn('/bin/zsh', ['-d', '-i'], {
    ...size, cwd: info.path, name: 'xterm-256color',
    env: { HOME: homedir(), PATH: process.env.PATH, LANG: 'en_US.UTF-8', SHELL: '/bin/zsh',
      ZDOTDIR: resolve(import.meta.dirname, '../shell'), TWIST_PTY_MARKER: marker },
  }));
  windowsJobs?.register(info, shell);
  let exited = false;
  let ending: Promise<void> | undefined;
  let buffered = 0;
  let paused = false;
  let revision = 0;
  let editing = false;
  let lineOpen = false;
  let continuation = false;
  let submitting = false;
  let pasteTail: string | undefined;
  let cancelled: { viewer?: string; owner: string | Send; start?: typeof boundary } | undefined;
  let running: { start: typeof prompt; output: typeof prompt; tail?: number } | undefined;
  const changes: { marker: ReturnType<typeof directories.add>; path: string }[] = [];
  // A builtin can run without a child process. Never infer an interactive shell is idle from ps alone.
  // ZLE reports an empty primary input buffer independently of the prompt or paste mode.
  if (!service) {
    info.cwd = info.path;
    screen.parser.registerOscHandler(windows ? 633 : 6971, data => {
      if (!data.startsWith(marker + ':')) return false;
      const state = data.slice(marker.length + 1);
      if (state === 'tail') {
        const buffer = screen.buffer.active;
        if (running && buffer.type === 'normal' && buffer.cursorX > 0) {
          // Count cells from the logical line start so resizing cannot include zsh's padding.
          let cells = buffer.cursorX;
          for (let row = directories.cursor(); row > 0 && buffer.getLine(row)?.isWrapped; row--) {
            const pad = buffer.getLine(row)?.getCell(0)?.getWidth() === 2 && !buffer.getLine(row - 1)?.getCell(screen.cols - 1)?.getChars();
            cells += screen.cols - Number(pad);
          }
          running.tail = cells;
        }
        return true;
      }
      if (state === 'start' || /^end:\d+$/.test(state)) {
        // Cancelling a parsed continuation starts a new primary prompt.
        if (cancelled && !cancelled.start) {
          if (state === 'start') cancelled = undefined;
          else cancelled.start = clearFrom(cancelled.viewer, directories.cursor());
        }
        continuation = false;
        const buffer = screen.buffer.active;
        if (buffer.type === 'normal' && buffer.cursorX === 0) {
          if (state === 'start') {
            running?.output?.dispose();
            running = { start: prompt, output: mark(directories.cursor()) };
            lineOpen = editing = false;
            return true;
          }
          if (running?.start && !running.start.isDisposed && running.output && !running.output.isDisposed) {
            const entry = commands.add([running.start.line, running.output.line, directories.cursor(), state !== 'end:0', running.tail]);
            if (entry) completed.push(entry);
          }
        }
        running?.output?.dispose();
        running = undefined;
        return true;
      }
      if (!windows && state === 'prompt') {
        // ZLE can redraw the prompt on a different row after the terminal reflows.
        drawnPrompt?.dispose();
        drawnPrompt = screen.registerMarker(0);
        return true;
      }
      if (state.startsWith('cwd:')) {
        const value = state.slice(4);
        const path = isAbsolute(value) && value.length <= 4096 &&
          !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value) ? value : '';
        if (info.cwd !== path) {
          info.cwd = path;
          changes.push({ marker: directories.add(directories.cursor(), path), path });
        }
        return true;
      }
      if (state !== 'idle' && state !== 'pending' && state !== 'busy' && state !== 'continuation') return false;
      continuation = state === 'continuation';
      if (state === 'busy') {
        submitting = false;
        pasteTail = undefined;
        if (drawnPrompt && !drawnPrompt.isDisposed) {
          prompt?.dispose();
          prompt = mark(drawnPrompt.line);
        }
        drawnPrompt?.dispose();
        drawnPrompt = undefined;
      }
      if (!lineOpen && state !== 'busy' && !continuation) {
        prompt?.dispose();
        prompt = mark();
      }
      lineOpen = state === 'idle' || state === 'pending';
      editing = state === 'idle';
      revision++;
      return true;
    });
  }
  const idleCandidate = () => !service && editing && !ending && !exited && info.clients <= 1 && !buffered && !paused;
  function emit(frame: ConsoleFrame) {
    for (const [send, view] of viewers) if (view.ready) send(frame);
  }
  // Keep macOS clear's scrollback erase, home and display erase at one size,
  // even when the PTY splits them across reads. Forward every byte unchanged.
  const erase = '\x1b[3J\x1b[H\x1b[2J';
  let tail = '';
  let resizePending = false;
  function resizeScreen() {
    if (exited || ending) return;
    const { cols, rows } = size;
    if (screen.cols === cols && screen.rows === rows) return;
    const start = tail.lastIndexOf('\x1b[3J');
    if (start >= 0 && erase.startsWith(tail.slice(start))) {
      resizePending = true;
      return;
    }
    screen.resize(cols, rows);
    emit({ type: 'resize', cols, rows });
  }
  function queueResize() {
    resizePending = false;
    if (!service && buffered) screen.write('', resizeScreen);
    else resizeScreen();
  }
  function resize() {
    if (exited || ending) return;
    const sizes = [...viewers.values()].flatMap(view => view.size ?? []);
    if (!sizes.length) return;
    // One PTY has one viewport. Both clients must be able to see its last line.
    const cols = Math.min(...sizes.map(s => s.cols));
    const rows = Math.min(...sizes.map(s => s.rows));
    if (cols === size.cols && rows === size.rows) return;
    try {
      shell.resize(cols, rows);
      size.cols = cols;
      size.rows = rows;
      queueResize();
    } catch { /* The child may have exited before its exit event arrived. */ }
  }
  const dataListener = shell.onData(text => {
    if (exited) return;
    buffered += text.length;
    if (buffered > 256 * 1024 && !paused) { shell.pause(); paused = true; }
    screen.write(text, () => {
      if (exited && !service) return;
      buffered -= text.length;
      if (changes.length) changed();
      const cursor = directories.cursor();
      emit({ type: 'output', text, commands: completed.length ? completed.splice(0).filter(item => commands.entries.has(item))
        .map(({ start, output, end, failed, tail }) => [start.line - cursor, output.line - cursor, end.line - cursor, failed, tail]) : undefined,
        directories: changes.length ? changes.splice(0).map(({ marker, path }) =>
        [Math.max(0, marker?.line ?? 0) - directories.cursor(), path]) : undefined });
      if (cancelled?.start) {
        for (const [send, view] of viewers) {
          if (view.ready && view.owner === cancelled.owner) {
            send({ type: 'output', text: '\x1b[H\x1b[2J\x1b[3J' + visibleScreen(cancelled.start.line) });
          }
        }
        cancelled = undefined;
      }
      if (!service) tail = (tail + text.slice(-erase.length)).slice(-erase.length);
      if (resizePending) queueResize();
      if (!exited && paused && buffered < 64 * 1024) { shell.resume(); paused = false; }
    });
  });
  const exitListener = shell.onExit(({ exitCode, signal }) => {
    exited = true;
    dataListener.dispose();
    exitListener.dispose();
    if (!service) {
      viewers.clear();
      screen.dispose();
      remove();
      return;
    }
    info.exit = { exitCode, stopped: service.stopping(), signal: signal ? Object.entries(constants.signals).find(([, n]) => n === signal)?.[0] ?? String(signal) : undefined };
    info.clients = 0;
    // Drain queued parser writes before capturing the last screen or detaching live viewers.
    remove(new Promise<Screen>(resolve => {
      screen.write('', () => {
        const words = labels[service.language()];
        const status = info.exit!.stopped ? words.serviceStopped : signal || exitCode !== 0 ?
          words.serviceExitReason.replace('{{code}}', info.exit!.signal ?? String(exitCode)) : words.serviceEnded;
        const final = history();
        const line = '\x1b[0m\r\n' + status;
        resolve({ ...final, text: final.text + line });
        emit({ type: 'output', text: line });
        emit({ type: 'exit' });
        viewers.clear();
        screen.dispose();
      });
    }));
  });

  return {
    info,
    pid: shell.pid,
    history,
    idleCandidate,
    token: () => info.id + ':' + revision,
    status: () => ending ? 'stopping' : info.clients > 1 ? 'sharedTerminal' :
      lineOpen && !editing ? 'pendingTerminal' : 'busyTerminal',
    async idle() {
      if (windowsJobs) return idleCandidate() && windowsJobs.count(info) === 1;
      const tty = (shell as IPty & { ptsName?: string }).ptsName?.match(/^\/dev\/(ttys\d+)$/)?.[1];
      if (!tty || !idleCandidate()) return false;
      const result = await run('/bin/ps', ['-t', tty, '-o', 'pid=,ppid=,pgid=,tpgid=,state=,comm='],
        { timeout: 1000 }).catch(() => null);
      const fields = result?.stdout.trim().split(/\s+/);
      if (!fields || fields.length !== 6 || Number(fields[0]) !== shell.pid || Number(fields[1]) !== process.pid ||
        Number(fields[2]) !== shell.pid || Number(fields[3]) !== shell.pid || !/^[SI]/.test(fields[4]!) ||
        !/^(\/bin\/)?zsh$/.test(fields[5]!)) return false;
      const noChildren = await run('/usr/bin/pgrep', ['-P', String(shell.pid)], { timeout: 1000 })
        .then(() => false, error => error.code === 1 && !error.killed);
      return noChildren && idleCandidate();
    },
    requestExit() {
      if (!idleCandidate()) return;
      if (windowsJobs) {
        if (windowsJobs.count(info) === 1) windowsJobs.stop(info.id);
        return;
      }
      try { shell.write('\x04'); } catch { /* A concurrent exit is checked by the session owner. */ }
    },
    async verify() {
      if (windowsJobs) {
        if (!exited && windowsJobs.members(info).some(row => row.pid === shell.pid)) return;
        throw new ProjectError('unavailable');
      }
      // The native spawn helper may still be changing directories when spawn returns.
      for (const delay of [0, 30, 80, 160]) {
        await wait(delay);
        if (exited) break;
        const result = await run('/usr/sbin/lsof', ['-nP', '-a', '-p', String(shell.pid), '-d', 'cwd', '-Fn'],
          { timeout: 1000 }).catch(() => null);
        if (!exited && result?.stdout.split('\n').includes('n' + info.path)) return;
      }
      throw new ProjectError('unavailable');
    },
    attach(send: Send, viewer?: string) {
      if (ending || exited) throw new ProjectError('outdated');
      // Count the viewer before a removal can race the queued screen snapshot.
      const view = { owner: viewer || send, ready: false };
      viewers.set(send, view);
      const clients = audience();
      if (clients > info.clients) info.joins++;
      if (clients !== info.clients) {
        info.clients = clients;
        changed();
      }
      // Serialize at a parser boundary so pending bytes are neither lost nor replayed twice.
      let detached = false;
      screen.write('', () => {
        if ((exited && !service) || detached) return;
        view.ready = true;
        const start = cleared.get(viewer)?.line;
        const text = visibleScreen(start);
        send({ type: 'screen', text, cols: screen.cols, rows: screen.rows, directories: directories.snapshot(start ?? 0),
          commands: commands.snapshot(start) });
      });
      return {
        clearHistory(includeInput = false) {
          if (!view.ready || detached || exited || screen.buffer.active.type !== 'normal') return;
          const eraseInput = includeInput && !windows && !service && !ending && !submitting && pasteTail === undefined &&
            !cancelled && (lineOpen && !editing || continuation);
          if (eraseInput) {
            if (continuation) cancelled = { viewer, owner: view.owner };
            shell.write('\x1b[6971~');
          }
          // ZLE may draw a pending command over several hard line breaks.
          const start = clearPromptLine();
          if (clearFrom(viewer, start) && !eraseInput) {
            // Local wrap flags cannot reach across ZLE line breaks or above the viewport.
            // Redraw only this viewer's cells in stream order, without writing to the shell.
            if (start !== undefined && start < Math.max(screen.buffer.normal.baseY, lineStart())) {
              send({ type: 'output', text: '\x1b[H\x1b[2J\x1b[3J' + visibleScreen(start) });
            }
          }
        },
        input(text: string) {
          if (view.ready && !detached && !ending && !exited) {
            revision++;
            editing = false;
            // Do not let an earlier queued prompt overtake subsequent input.
            if (buffered) screen.write('', () => { editing = false; });
            if (windows && /[\r\n]/.test(text)) lineOpen = false;
            // Enter may already be on its way to a builtin or foreground job
            // before line-finish arrives. A bracketed paste can span frames.
            if (!windows && !service && (lineOpen || continuation)) {
              if (text.startsWith('\x1b[200~')) pasteTail = '';
              if (pasteTail !== undefined) {
                pasteTail = (pasteTail + text).slice(-6);
                if (pasteTail === '\x1b[201~') pasteTail = undefined;
              } else if (/[\r\n]/.test(text)) submitting = true;
            }
            shell.write(text);
          }
        },
        fit(cols: number, rows: number) {
          const view = viewers.get(send);
          if (!view?.ready) return;
          view.size = { cols, rows };
          resize();
        },
        detach() {
          detached = true;
          if (!viewers.delete(send) || exited) return;
          const clients = audience();
          resize();
          if (clients !== info.clients) {
            info.clients = clients;
            changed();
          }
        },
      };
    },
    end(children = new Set<number>()) {
      if (service) throw new ProjectError('outdated');
      const { clients, joins } = info;
      ending ??= stopShell(info, shell, () => exited, children, () => {
        if (clients !== info.clients || joins !== info.joins) throw new ProjectError('outdated');
      }).finally(() => { ending = undefined; });
      return ending;
    },
  };
}

export function createTerminals(changed: () => void, language: () => Language, verifyProject: (id: number) => Promise<void>) {
  const continuing = new Set<Promise<void>>();
  let draining = false;
  const processes = terminalProcesses();
  const snapshots = new Set<Promise<Screen>>();
  const sessions = new Map<string, ReturnType<typeof createSession>>();
  // Keep the tab visible while the final PTY bytes drain and the shell takes over.
  const finished = new Map<string, { info: TerminalSession; screen: Promise<Screen> }>();
  const installs = new Map<string, ReturnType<typeof installationOutput>>();
  const starting = new Set<ReturnType<typeof createSession>>();
  // A retry may need to wait for children whose original shell is already gone.
  const children = new Map<number, TerminalSession>();
  function childrenAlive(group = new Set(children.keys())) {
    for (const pid of group) {
      try { process.kill(pid, 0); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') { group.delete(pid); children.delete(pid); } }
    }
    return group.size > 0;
  }
  function survivors() {
    return processes.remaining().filter(info => !sessions.has(info.id) && ![...starting].some(s => s.info === info));
  }
  const retiring = new Map<string, Promise<void>>();
  async function force(target?: string) {
    if (!target) return retire();
    const removal = retire(target);
    retiring.set(target, removal);
    try { await removal; }
    finally { retiring.delete(target); }
  }
  async function retire(target?: string) {
    const pending = () => (target ? sessions.has(target) : sessions.size || starting.size || childrenAlive()) ||
      processes.alive(target);
    // Do not write to a terminal during restart, even at an apparently empty prompt.
    processes.force(target);
    for (let i = 0; i < 40 && pending(); i++) await wait(50);
    if (pending()) throw new ProjectError('terminalStillRunning');
    if (!target) await Promise.all(snapshots);
  }
  let next = 0;
  let closing = false;
  function get(id: string) {
    const session = sessions.get(id);
    if (!session || closing) throw new ProjectError('outdated');
    return session;
  }
  return {
    force,
    usage(at: number) {
      const active = new Map<TerminalSession, number>();
      for (const { info, pid } of installs.values()) if (pid && !info.exit) active.set(info, pid);
      return processes.usage(active, at);
    },
    async drain(stop: () => Promise<void>) {
      draining = true;
      try {
        await Promise.all(continuing);
        await stop();
      } finally { draining = false; }
    },
    list: () => [...sessions.values(), ...finished.values(), ...installs.values()].map(s => s.info).sort((a, b) => a.number - b.number),
    retain(ids: Set<number>) {
      for (const [id, entry] of installs) if (!ids.has(entry.info.project!)) installs.delete(id);
      for (const [id, entry] of finished) if (!ids.has(entry.info.project!)) finished.delete(id);
    },
    view(id: string) {
      const install = installs.get(id);
      if (install && !closing) return install;
      const entry = finished.get(id);
      if (!entry || closing) return get(id);
      return {
        attach(send: Send) {
          let detached = false;
          void entry.screen.then(frame => {
            if (detached || finished.get(id) !== entry) return;
            send(frame);
            send({ type: 'exit' });
          });
          return { input() {}, fit() {}, detach() { detached = true; } };
        },
      };
    },
    registerInstall(project: number, path: string, child: import('node:child_process').ChildProcess) {
      const id = randomBytes(24).toString('hex');
      for (const [key, item] of installs) if (item.info.project === project) installs.delete(key);
      for (const [key, entry] of finished) if (entry.info.install && entry.info.project === project) finished.delete(key);
      const info = { id, number: ++next, project, path, install: true, clients: 0, joins: 0 };
      windowsJobs?.register(info, child);
      if (windowsJobs) child.once('close', () => processes.retire(id));
      installs.set(id, installationOutput(info, child, changed));
      changed();
      if (windowsJobs) return id;
    },
    registerService(project: number, path: string, child: IPty, stopping: () => boolean, discarded: () => boolean) {
      for (const [key, item] of installs) if (item.info.project === project) installs.delete(key);
      const id = randomBytes(24).toString('hex');
      for (const [key, entry] of finished) if (entry.info.install && entry.info.project === project) finished.delete(key);
      const info: TerminalSession = { id, number: ++next, project, path, service: true, clients: 0, joins: 0 };
      const session = createSession(info, changed, screen => {
        processes.retire(id);
        if (!sessions.delete(id)) return;
        if (screen) {
          snapshots.add(screen);
          void screen.finally(() => snapshots.delete(screen));
          if (!closing) finished.set(id, { info, screen });
          if (!closing && !draining && !discarded()) {
            const resume = async () => {
              const previous = await screen;
              // A project restart verifies that the old process tree is gone before reusing the tab.
              await retiring.get(id);
              const verify = async () => {
                if (closing || draining || finished.get(id)?.info !== info) throw new ProjectError('outdated');
                await verifyProject(project);
              };
              await this.start(project, path, verify, info.name, { info, screen: previous });
            };
            const pending = resume().catch(error => {
              if (!(error instanceof ProjectError)) console.error('Unable to resume terminal', error);
            }).finally(() => continuing.delete(pending));
            continuing.add(pending);
          }
        }
        changed();
      }, { child, language, stopping: () => draining || stopping() });
      processes.register(info, child.pid);
      sessions.set(id, session);
      changed();
      return id;
    },
    clear(id: string) {
      if (closing || !(installs.get(id)?.info.exit ? installs.delete(id) : finished.delete(id))) throw new ProjectError('outdated');
      changed();
    },
    async exitIdle(id: string) {
      const session = get(id);
      if (!session.idleCandidate()) throw new ProjectError('outdated');
      session.requestExit();
      for (let i = 0; sessions.has(id) && i < 30; i++) await wait(50);
      if (sessions.has(id)) throw new ProjectError('exitPending');
    },
    async endShell(id: string) {
      const owned = new Set<number>();
      const session = get(id);
      try { await session.end(owned); }
      finally {
        for (const pid of owned) children.set(pid, session.info);
      }
      for (let i = 0; i < 40 && childrenAlive(owned); i++) await wait(50);
      if (childrenAlive(owned)) throw new ProjectError('terminalStillRunning');
    },
    rename(id: string, name: string) {
      const session = get(id);
      if (!name.trim() || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) throw new ProjectError('invalidSettings');
      session.info.name = name.trim();
      changed();
    },
    busy: () => continuing.size > 0 || sessions.size > 0 || starting.size > 0 || childrenAlive() || processes.alive(),
    async inspect() {
      await Promise.all(continuing);
      const list = [...sessions.values()];
      const ids = () => list.map(s => s.token()).join(',');
      const tokens = list.map(s => s.token());
      const before = tokens.join(',');
      const checks = await Promise.all(list.map(s => s.idle()));
      const valid = () => ids() === before && sessions.size === list.length && !starting.size && !childrenAlive() &&
        list.every(s => sessions.get(s.info.id) === s);
      childrenAlive();
      const waiting = [...new Set([...children.values(), ...survivors()])];
      const idle = (includeServices = false) => !waiting.length && valid() && list.every((s, i) =>
        includeServices && s.info.service ? s.info.clients <= 1 : checks[i] && s.idleCandidate());
      return {
        ids: before, idle,
        items: [
          ...list.flatMap((s, i) => sessions.get(s.info.id) !== s ? [] : [{
            id: s.info.id, number: s.info.number, project: s.info.project, name: s.info.name,
            service: !!s.info.service, status: s.info.service ? 'running' :
              tokens[i] !== s.token() ? 'busyTerminal' : checks[i] ? 'idleTerminal' : s.status(),
          } as const]),
          ...[...starting].map(({ info }) => ({
            number: info.number, project: info.project, name: info.name, status: 'starting' as const,
          })),
          ...waiting.map(info => ({
            number: info.number, project: info.project, name: info.name, status: 'waitingChild' as const,
          })),
        ],
        async close() {
          if (!idle()) return false;
          for (const session of list) session.requestExit();
          for (let attempt = 0; sessions.size && attempt < 30; attempt++) await wait(50);
          return !sessions.size && !starting.size;
        },
      };
    },
    get,
    async capture() {
      await Promise.all(continuing);
      const entries = [...sessions.values()].map(s => ({ info: { ...s.info }, screen: s.history() }));
      for (const value of finished.values()) entries.push({ info: value.info, screen: await value.screen });
      for (const value of installs.values()) if (value.info.exit) entries.push({ info: value.info, screen: value.screen() });
      const saved: SavedTerminal[] = [];
      for (const { info, screen } of entries) {
        const path = info.cwd ?? info.path;
        const key = path && await identity(path).catch(() => undefined);
        if (key) saved.push({ info: { ...info, clients: 0, joins: 0 }, screen, identity: key });
      }
      return saved;
    },
    async finishCapture(entries: SavedTerminal[]) {
      for (const entry of entries) {
        if (!entry.info.service || entry.info.exit) continue;
        const last = finished.get(entry.info.id);
        if (!last?.info.exit) continue;
        entry.info.exit = { ...last.info.exit, stopped: true };
        entry.screen = await last.screen;
      }
    },
    async restore(entries: SavedTerminal[]) {
      for (const entry of entries) next = Math.max(next, entry.info.number);
      for (const { info, screen, identity: key } of entries) {
        const path = info.cwd ?? info.path;
        const verify = async () => {
          if (info.project !== null) await verifyProject(info.project);
          if (await identity(path) !== key) throw new ProjectError('unavailable');
        };
        try {
          if (info.install) {
            await verify();
            if (info.exit) finished.set(info.id, { info, screen: Promise.resolve(screen) });
          } else await this.start(info.project, path, verify, info.name, { info, screen });
        } catch (error) {
          // A removed or replaced directory must not redirect a restored shell to another path.
          if (!(error instanceof ProjectError) && !['ENOENT', 'ENOTDIR', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        }
      }
    },
    async start(project: number | null, path: string, verify: () => Promise<void>, name?: string,
      previous?: Pick<SavedTerminal, 'info' | 'screen'>) {
      await verify();
      const key = await identity(path);
      if (closing) throw new ProjectError('busy');
      const id = previous?.info.id ?? randomBytes(24).toString('hex');
      const session = createSession({ id, number: previous?.info.number ?? ++next, name: name || undefined, project, path,
        serviceOutput: previous?.info.service || previous?.info.serviceOutput, clients: 0,
        joins: previous?.info.service ? previous.info.joins + 1 : 0 }, changed, () => {
        processes.retire(id);
        if (sessions.delete(id)) changed();
        starting.delete(session);
      }, undefined, previous?.screen);
      processes.register(session.info, session.pid);
      starting.add(session);
      try {
        await session.verify();
        await verify();
        if (key !== await identity(path) || closing || !starting.has(session)) throw new ProjectError('outdated');
        starting.delete(session);
        finished.delete(id);
        sessions.set(id, session);
        changed();
        return { session: id };
      } catch (error) {
        // Keep ownership visible if a launch fails and the shell cannot exit immediately.
        await session.end();
        throw error;
      }
    },
    async close() {
      closing = true;
      await Promise.all(continuing);
      finished.clear();
      installs.clear();
      await Promise.all(snapshots);
      await Promise.all([...sessions.values(), ...starting].filter(session => !session.info.service).map(session => session.end()));
    },
  };
}
