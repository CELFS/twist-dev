// Called only by node apps/desktop/scripts/package-mac.mjs --sign-update.
// The key stays outside the build tree. Verify it against the key compiled into the desktop app.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { constants, lstat, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { product, updateKey, verifyManifest } from '../src/update-manifest.ts';
import trusted from '../src/update-key.json' with { type: 'json' };

async function signingKey() {
  const home = homedir();
  const config = join(home, '.config');
  const project = join(config, 'twist-dev');
  const folder = join(project, 'release-signing');
  for (const directory of [home, config, project, folder]) {
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o022 ||
        (directory === folder && (stat.mode & 0o7777) !== 0o700) || await realpath(directory) !== directory)
      throw new Error('Unsafe update signing directory');
  }
  const path = join(folder, 'update-ed25519.pem');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o7777) !== 0o600 ||
        await realpath(path) !== path) throw new Error('Unsafe update signing key');
    const key = createPrivateKey(await file.readFile());
    if (!createPublicKey(key).equals(updateKey(trusted.publicKey))) throw new Error('Update signing key mismatch');
    return key;
  } finally {
    await file.close();
  }
}

export async function signArchive(path, name, version, arch, notes) {
  const key = await signingKey();
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || await realpath(path) !== path) throw new Error('Unsafe archive path');
    const bytes = await file.readFile();
    const asset = { version, arch, name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    const payload = JSON.stringify({ product, ...asset, notes });
    const envelope = { payload, signature: sign(null, Buffer.from(payload), key).toString('base64') };
    verifyManifest(envelope, asset, trusted.publicKey);
    return envelope;
  } finally {
    await file.close();
  }
}
