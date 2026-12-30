// Cross-compile the Windows x64 process and trash helpers on macOS with Clang and the Rust toolchain's LLD.
// Run from the repository root with: node apps/server/scripts/build-windows.mjs
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const src = join(import.meta.dirname, 'windows-processes.c');
const output = join(import.meta.dirname, '../dist/prebuilds/win32-x64');
mkdirSync(output, { recursive: true });
const dir = mkdtempSync(join(output, '.build-'));
function run(file, ...args) {
  return execFileSync(file, args, { cwd: dir, encoding: 'utf8', env: { ...process.env, TMPDIR: dir } }).trim();
}
try {
  const target = run('rustc', '-vV').match(/^host: (.+)$/m)[1];
  const linker = join(run('rustc', '--print', 'sysroot'), 'lib/rustlib', target, 'bin/rust-lld');
  const link = (...args) => run(linker, '-flavor', 'link', ...args, '/machine:x64');
  const code = readFileSync(src, 'utf8');
  function imports(name, symbols) {
    writeFileSync(join(dir, name + '.def'), 'LIBRARY ' + name + '\nEXPORTS\n' + symbols.join('\n') + '\n');
    link('/lib', '/def:' + name + '.def', '/out:' + name + '.lib');
    return name + '.lib';
  }
  const libraries = [
    imports('node.exe', [...new Set([...code.matchAll(/\b(napi_\w+)\(/g)].map(m => m[1]).filter(s => s !== 'napi_register_module_v1'))]),
    imports('kernel32.dll', [...code.matchAll(/^API .*?\b(\w+)\(/gm)].map(m => m[1]).filter(s => s !== 'GetExtendedTcpTable')),
    imports('iphlpapi.dll', ['GetExtendedTcpTable']),
  ];
  run('clang', '--target=x86_64-pc-windows-msvc', '-std=c11', '-O2', '-Werror', '-ffreestanding',
    '-I', join(dirname(process.execPath), '../include/node'), '-c', src, '-o', 'process.obj');
  link('/dll', '/noentry', '/nodefaultlib', '/out:' + join(output, 'process.node'), 'process.obj', ...libraries);
  const trashLibraries = [
    imports('kernel32.dll', ['GetCommandLineW', 'CreateFileW', 'GetFileInformationByHandle',
      'GetFileInformationByHandleEx', 'CloseHandle', 'ExitProcess']),
    imports('ole32.dll', ['CoInitializeEx', 'CoUninitialize', 'CoCreateInstance']),
    imports('shell32.dll', ['CommandLineToArgvW', 'SHCreateItemFromParsingName']),
  ];
  run('clang++', '--target=x86_64-pc-windows-msvc', '-std=c++17', '-O2', '-Werror', '-ffreestanding',
    '-fno-rtti', '-fno-exceptions', '-c', join(import.meta.dirname, 'trash-windows.cpp'), '-o', 'trash.obj');
  link('/entry:start', '/subsystem:windows', '/nodefaultlib', '/out:' + join(output, 'trash-helper.exe'),
    'trash.obj', ...trashLibraries);
} finally { rmSync(dir, { recursive: true, force: true }); }
