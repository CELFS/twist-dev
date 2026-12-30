import { remoteScripts } from './script-channel.ts';
import { inspectScripts, scriptTypes } from './script-types.ts';

self.onmessage = async ({ data: { path, text, port, paths, query } }) => {
  const read = remoteScripts(port);
  try { self.postMessage(paths ? await inspectScripts(paths, read, query) : await scriptTypes(path, text, read)); }
  catch { self.postMessage(null); }
  finally { port.close(); }
};
