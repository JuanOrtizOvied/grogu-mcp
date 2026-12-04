import { createHash } from 'node:crypto';

// ---------------------------------------------------------------------------
// Token-based account identity (no-login mode).
// A pre-shared, per-account token identifies the account WITHOUT an interactive
// login. The raw token is never stored: we derive a stable, opaque subject from
// its hash and use THAT as the identity, so the whole persistence stack (which
// keys off a subject, like the Auth0 `sub`) works unchanged.
// ---------------------------------------------------------------------------

/** Minimum token length accepted; a short token is too easy to guess. */
export const MIN_TOKEN_LENGTH = 24;

/** True when the token is a string of at least MIN_TOKEN_LENGTH chars (after trim). */
export function isValidToken(token: unknown): token is string {
  return typeof token === 'string' && token.trim().length >= MIN_TOKEN_LENGTH;
}

/**
 * Derive a stable account subject (`tok_<32 hex>`) from a pre-shared token.
 * Deterministic and one-way: the same token always yields the same subject, and
 * the raw token is never persisted. Throws on an invalid token so junk never
 * creates an account.
 */
export function tokenToSub(token: string): string {
  if (!isValidToken(token)) throw new Error('token inválida');
  const hash = createHash('sha256').update(token.trim()).digest('hex').slice(0, 32);
  return `tok_${hash}`;
}
