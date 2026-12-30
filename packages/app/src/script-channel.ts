import type { ScriptRead } from './script-project';

export function serveScripts(read: ScriptRead, signal: AbortSignal) {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = async ({ data: { id, path } }) => {
    const text = await read(path);
    if (!signal.aborted) port1.postMessage({ id, text });
  };
  signal.addEventListener('abort', () => port1.close(), { once: true });
  return port2;
}

export function remoteScripts(port: MessagePort): ScriptRead {
  let sequence = 0;
  const pending = new Map<number, (text?: string) => void>();
  port.onmessage = ({ data: { id, text } }) => {
    pending.get(id)?.(text);
    pending.delete(id);
  };
  return path => new Promise(resolve => {
    const id = ++sequence;
    pending.set(id, resolve);
    port.postMessage({ id, path });
  });
}
