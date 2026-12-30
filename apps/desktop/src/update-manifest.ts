import { createPublicKey, verify } from 'node:crypto';
import type { UpdateNotes } from '@twist/core';

export const product = 'dev.twist.desktop';
export const metadataLimit = 4096;
export const stableVersion = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

export function compareVersion(left: string, right: string) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  return a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
}

export function updateNotes(input: unknown): UpdateNotes | undefined {
  if (input === undefined) return;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid update notes');
  const notes: UpdateNotes = {};
  for (const [language, text] of Object.entries(input)) {
    if ((language !== 'en' && language !== 'zh') || !text || typeof text !== 'object' || Array.isArray(text))
      throw new Error('Invalid update language');
    const copy: NonNullable<UpdateNotes['en']> = {};
    for (const [key, value] of Object.entries(text)) {
      if ((key !== 'title' && key !== 'summary') || typeof value !== 'string' || !value.trim() ||
          /[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)) throw new Error('Invalid update text');
      copy[key] = value.trim();
    }
    if (copy.title || copy.summary) notes[language] = copy;
  }
  return notes.zh || notes.en ? notes : undefined;
}

export function updateKey(encoded: string) {
  const key = createPublicKey({ key: Buffer.from(encoded, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519' || key.export({ format: 'der', type: 'spki' }).toString('base64') !== encoded)
    throw new Error('Invalid update public key');
  return key;
}

export interface StableAsset {
  version: string;
  arch: string;
  name: string;
  size: number;
  sha256: string;
}

// Sign the exact UTF-8 payload. Never take a key, a URL or a destination path from the manifest.
export function verifyManifest(input: unknown, asset: StableAsset, publicKey: string) {
  const envelope = input as { payload: string; signature: string };
  if (typeof envelope?.payload !== 'string' || typeof envelope.signature !== 'string')
    throw new Error('Invalid update manifest');
  const signature = Buffer.from(envelope.signature, 'base64');
  if (signature.length !== 64 || signature.toString('base64') !== envelope.signature ||
      !verify(null, Buffer.from(envelope.payload), updateKey(publicKey), signature))
    throw new Error('Invalid update signature');
  const data = JSON.parse(envelope.payload);
  if (data.product !== product || data.version !== asset.version || data.arch !== asset.arch ||
      data.name !== asset.name || data.size !== asset.size || data.sha256 !== asset.sha256)
    throw new Error('Mismatched update manifest');
  return updateNotes(data.notes);
}
