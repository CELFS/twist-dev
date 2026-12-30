import { remoteScripts } from './script-channel.ts';
import { scriptTypes } from './script-types.ts';

self.onmessage = async ({ data: { path, text, port } }) => {
  try { self.postMessage(await scriptTypes(path, text, remoteScripts(port))); }
  catch { self.postMessage(null); }
  finally { port.close(); }
};
