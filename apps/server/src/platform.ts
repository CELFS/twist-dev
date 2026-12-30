import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { powershell, windows } from '../../../packages/platform/src/open-target.ts';
export { openTarget, powershell, windows } from '../../../packages/platform/src/open-target.ts';

const run = promisify(execFile);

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
