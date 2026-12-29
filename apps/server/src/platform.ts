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
