import { createRequire } from 'node:module';

// Source, local builds and the signed app use the same macOS binary and JS wrapper.
const load = createRequire(import.meta.url);
const pty: typeof import('node-pty') = load(process.platform === 'darwin' ? '../dist/pty.cjs' : 'node-pty');
export default pty;
