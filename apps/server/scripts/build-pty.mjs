// Build the macOS PTY runtime and background preview helper without changing node_modules.
// Run from the workspace root with: node apps/server/scripts/build-pty.mjs
import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';

if (process.platform === 'darwin') {
  const server = resolve(import.meta.dirname, '..');
  const pty = await realpath(join(server, 'node_modules/node-pty'));
  const headers = dirname(createRequire(join(pty, 'package.json')).resolve('node-addon-api'));
  const source = await readFile(join(pty, 'src/unix/pty.cc'), 'utf8');
  // Recheck resource ownership before compiling a different node-pty version.
  if (hash('sha256', source) !== '5e1005d6bdcfbe97b486ee415419fe7adae99035047f07340fbad36419e0bae6') {
    throw new Error('Unexpected node-pty source. Review macOS descriptor cleanup before building.');
  }
  // The parent owns the spare descriptors, its copy of the slave and the waiter's kqueue.
  // Transfer only the actual master to the JS stream after a successful spawn.
  const processes = await readFile(join(import.meta.dirname, 'pty-processes.cc'), 'utf8');
  const patched = source
    .replace('Napi::Object init(', () => processes + '\nNapi::Object init(')
    .replace('  return exports;', `  exports.Set("processBirth", Napi::Function::New(env, processBirth));
  exports.Set("processUsage", Napi::Function::New(env, processUsage));
  exports.Set("processTable", Napi::Function::New(env, processTable));
  return exports;`)
    .replace('  int low_fds[3];', `  struct SpawnFiles {
    int low[3] = {-1, -1, -1};
    int slave = -1;
    int master = -1;
    ~SpawnFiles() {
      for (int fd : low) if (fd >= 0) close(fd);
      if (slave >= 0) close(slave);
      if (master >= 0) close(master);
    }
  } files;
  auto& low_fds = files.low;`)
    .replace('*master = posix_openpt', '*master = files.master = posix_openpt')
    .replace('  int slave;\n  char slave_pty_name', '  int& slave = files.slave;\n  char slave_pty_name')
    .replace('int res = grantpt(*master) || unlockpt(*master);', 'int res = grantpt(*master) == -1 ? -1 : unlockpt(*master);')
    .replace('for (; count > 0; count--) {\n    close(low_fds[count]);\n  }', 'if (*err == 0) files.master = -1;')
    .replace('    }\n#else\n    while (true)', '    }\n    if (kq >= 0) close(kq);\n#else\n    while (true)');
  const native = 'prebuilds/darwin-' + process.arch;
  const dist = join(server, 'dist');
  await mkdir(join(dist, native), { recursive: true });
  const stage = await mkdtemp(join(dist, '.pty-'));
  try {
    execFileSync('/usr/bin/clang++', ['-std=c++17', '-O2', '-bundle', '-undefined', 'dynamic_lookup',
      '-I', headers, '-I', resolve(dirname(process.execPath), '../include/node'), '-x', 'c++', '-',
      '-o', join(stage, 'pty.node')], { input: patched, env: { ...process.env, TMPDIR: stage } });
    await copyFile(join(pty, native, 'spawn-helper'), join(stage, 'spawn-helper'));
    await build({ entryPoints: [join(pty, 'lib/index.js')], bundle: true, platform: 'node', format: 'cjs',
      target: 'node24', outfile: join(stage, 'pty.cjs') });
    execFileSync('/usr/bin/clang', ['-O2', '-fobjc-arc', '-framework', 'AppKit', '-framework', 'CoreGraphics',
      join(import.meta.dirname, 'preview.m'), '-o', join(stage, 'preview-helper')], { env: { ...process.env, TMPDIR: stage } });
    execFileSync('/usr/bin/clang', ['-O2', '-fobjc-arc', '-framework', 'Foundation',
      join(import.meta.dirname, 'trash.m'), '-o', join(stage, 'trash-helper')], { env: { ...process.env, TMPDIR: stage } });
    for (const file of ['pty.node', 'spawn-helper', 'preview-helper', 'trash-helper']) await rename(join(stage, file), join(dist, native, file));
    await rename(join(stage, 'pty.cjs'), join(dist, 'pty.cjs'));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
