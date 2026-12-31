import { StringDecoder } from 'node:string_decoder';
import type { ChildProcess } from 'node:child_process';

// Filter complete lines, never individual pipe chunks. A credential can straddle two reads.
export function redactGit(text: string) {
  return text
    .replace(/(\b[a-z][\w+.-]*:\/\/)[^/\s]*@/gi, '$1***@')
    .replace(/(\b[a-z][\w+.-]*:\/\/[^\s?#]+)\?[^\s]*/gi, '$1?***')
    .replace(/((?:proxy-)?authorization|(?:set-)?cookie)(\s*[:=]\s*)[^\r\n]*/gi, '$1$2***')
    .replace(/(\b(?:basic|bearer)\s+)[\w+./=~-]+/gi, '$1***')
    .replace(/((?:password|passwd|token|secret|api[_-]?key|access[_-]?key|private[_-]?key|signature)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi, '$1***')
    .replace(/\b(?:gh[oprsu]_|github_pat_|glpat-|xox[baprs]-|sk-)[\w-]+/g, '***');
}

function gitOutput(child: ChildProcess, args: string[], write: (line: string, stdout: boolean) => void) {
  let i = 0;
  while (args[i] === '-c') i += 2;
  const action = args[i];
  // Read commands can return file contents, configuration or object data on stdout.
  const visible = ['push', 'merge', 'rebase', 'revert', 'stash', 'commit', 'checkout', 'fetch'].includes(action!);
  function pipe(stdout: boolean) {
    const decoder = new StringDecoder('utf8');
    let pending = '', privateKey = false;
    function line(value: string) {
      if (/-----BEGIN [^-]*PRIVATE KEY-----/.test(value)) privateKey = true;
      if (privateKey) {
        if (/-----END [^-]*PRIVATE KEY-----/.test(value)) privateKey = false;
        write('***\n', stdout);
      } else write(redactGit(value), stdout);
    }
    const stream = stdout ? child.stdout : child.stderr;
    stream?.on('data', chunk => {
      const next = decoder.write(chunk);
      let start = 0;
      for (const match of next.matchAll(/[\r\n]/g)) {
        line(pending + next.slice(start, match.index + 1));
        pending = '';
        start = match.index + 1;
      }
      pending += next.slice(start);
    });
    stream?.on('end', () => {
      pending += decoder.end();
      if (pending) line(pending);
    });
  }
  pipe(false);
  if (visible) pipe(true);
  return action;
}

const failures = new WeakMap<Error, string>();

export function captureGit(child: ChildProcess, args: string[], output?: (text: string) => void) {
  const lines: string[] = [];
  let streamed = false;
  const action = gitOutput(child, args, (line, stdout) => {
    output?.(line);
    if (line.endsWith('\r') && /\d+%/.test(line)) return;
    if (stdout && (action === 'push' ? /^(?:To |Done\s*$|[ *+=-]\t)/ : /^(?:Auto-merging |Updating |Fast-forward\s*$)/).test(line)) return;
    if (!output) lines.push(line);
    else if (line.trim()) streamed = true;
  });
  return (error: Error & { code?: string | number; signal?: string; syscall?: string }) => {
    const text = lines.join('');
    const facts = [error.syscall, error.code != null && 'code=' + error.code, error.signal && 'signal=' + error.signal];
    failures.set(error, streamed ? '' : text.trim() ? text : facts.filter(Boolean).join(' '));
    throw error;
  };
}

export function gitDiagnostic(error: unknown) {
  while (error instanceof Error) {
    const failure = failures.get(error);
    if (failure !== undefined) return failure;
    error = error.cause;
  }
}
