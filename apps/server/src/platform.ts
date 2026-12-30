import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const windows = process.platform === 'win32';
export const powershell = windows ? join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '';

export async function pickWindows(folder: boolean) {
  const script = [
    "$ErrorActionPreference='Stop'",
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
    'Add-Type -AssemblyName System.Windows.Forms',
    folder ? '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog' :
      "$dialog = New-Object System.Windows.Forms.OpenFileDialog; $dialog.Filter = 'Workspace|*.code-workspace'",
    'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($dialog.' +
      (folder ? 'SelectedPath' : 'FileName') + ') }',
  ];
  return (await run(powershell, ['-NoProfile', '-STA', '-Command', script.join('; ')],
    { windowsHide: true, timeout: 120000 })).stdout;
}

// Keep paths and URLs out of command source, including browser query strings.
export function openTarget(target: string, options: { timeout?: number; signal?: AbortSignal; reveal?: boolean; background?: boolean } = {}) {
  const { timeout, signal, reveal, background } = options;
  if (!windows) return run('/usr/bin/open', [...(reveal ? ['-R'] : background ? ['-g'] : []), target], { timeout, signal });
  const script = reveal ? "Start-Process explorer.exe -ArgumentList ('/select,\"' + $env:TWIST_TARGET + '\"')" :
    "(New-Object -ComObject Shell.Application).ShellExecute($env:TWIST_TARGET, '', '', 'open', " + (background ? 4 : 1) + ')';
  return run(powershell, ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + script],
    { timeout, signal, windowsHide: true, env: { ...process.env, TWIST_TARGET: target } });
}

// Resolve package manager shims through PowerShell's PATH search, never via a project-local cmd.exe.
export function managerCommand(manager: string, args: string[]): [string, string[]] {
  if (!windows) return [manager, args];
  if (!/^(npm|pnpm|yarn)$/.test(manager) || args.some(arg => !/^[\w.:-]+$/.test(arg))) throw new Error('Invalid command');
  const script = '& ' + manager + '.cmd ' + args.map(arg => "'" + arg + "'").join(' ') + '; exit $LASTEXITCODE';
  return [powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script]];
}

// Both the desktop and web clients use the local service's native trash.
export const trashTarget = windows ? 'recycle' : process.platform === 'darwin' ? 'trash' : undefined;

export async function trashFile(path: string, dev: bigint, ino: bigint, ctimeNs: bigint) {
  if (!trashTarget) throw new Error('trashFailed');
  const helper = join(import.meta.dirname, '../dist/prebuilds', process.platform + '-' + process.arch,
    windows ? 'trash-helper.exe' : 'trash-helper');
  await run(helper, [path, String(dev), String(ino), String(ctimeNs)], { windowsHide: true });
}
