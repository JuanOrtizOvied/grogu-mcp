import { createHash, randomBytes } from 'node:crypto';

// ---------------------------------------------------------------------------
// Opaque bearer tokens for the auth service and the admin session. The raw token
// is shown to the caller once; only its sha256 hash is stored, so a DB dump cannot
// be replayed. Generation and hashing are dependency-free (node:crypto, available
// in Workers via nodejs_compat).
// ---------------------------------------------------------------------------

const TOKEN_BYTES = 32;

/** A fresh, url-safe, unguessable token (~43 base64url chars for 32 bytes). */
export function generarTokenApi(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/** Stable sha256 (hex) of a raw token — this is what is stored and looked up. */
export function hashTokenApi(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}
