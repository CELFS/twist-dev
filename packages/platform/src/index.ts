import type { ClientKind } from '@twist/types';

// This value selects presentation only. It grants no desktop privileges.
export function clientKind(): ClientKind {
  return /\bElectron\//.test(navigator.userAgent) ? 'desktop' : 'web';
}
