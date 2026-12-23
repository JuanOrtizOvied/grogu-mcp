import type { QueryExecutor } from './pool.js';
import { generarTokenApi, hashTokenApi } from '../auth/apiToken.js';
import type { Rol } from './cuentas.js';

// ---------------------------------------------------------------------------
// Issue, verify and revoke the opaque tokens (see auth/apiToken.ts). A token is
// tied to a cuenta, so verifying it yields who is calling and their role.
// ---------------------------------------------------------------------------

export type PropositoToken = 'api' | 'sesion' | 'refresh';

const TTL_POR_DEFECTO: Record<PropositoToken, number> = {
  api: 60 * 60 * 1000, // 1 hour (short-lived access token; renew with a refresh token)
  sesion: 8 * 60 * 60 * 1000, // 8 hours
  refresh: 30 * 24 * 60 * 60 * 1000, // 30 days
};

export interface TokenEmitido {
  raw: string;
  expiresAt: string | null;
}

export interface IssueOpts {
  proposito?: PropositoToken;
  /** Lifetime in ms; null = never expires. Defaults by purpose. */
  ttlMs?: number | null;
}

function nuevoToken(ttlMs: number | null): TokenEmitido {
  return { raw: generarTokenApi(), expiresAt: ttlMs === null ? null : new Date(Date.now() + ttlMs).toISOString() };
}

/** Mint a token for an account. Stores only its hash; returns the raw token once. */
export async function issueApiToken(exec: QueryExecutor, cuentaId: string, opts: IssueOpts = {}): Promise<TokenEmitido> {
  const proposito: PropositoToken = opts.proposito ?? 'api';
  const { raw, expiresAt } = nuevoToken(opts.ttlMs === undefined ? TTL_POR_DEFECTO[proposito] : opts.ttlMs);
  await exec(
    `INSERT INTO api_tokens (cuenta_id, token_hash, proposito, expires_at) VALUES ($1, $2, $3, $4) RETURNING id`,
    [cuentaId, hashTokenApi(raw), proposito, expiresAt],
  );
  return { raw, expiresAt };
}

export interface TokenIdentidad {
  tokenId: string;
  cuentaId: string;
  proposito: PropositoToken;
  rol: Rol;
  userId: string | null;
  username: string;
}

/**
 * Resolve a raw token to its account, or null when it is unknown, revoked, expired,
 * or its account is inactive. Refreshes last_used_at best-effort (a failure there
 * never fails the verification).
 */
export async function verifyApiToken(exec: QueryExecutor, raw: string): Promise<TokenIdentidad | null> {
  if (!raw?.trim()) return null;
  const { rows } = await exec(
    `SELECT t.id, t.cuenta_id, t.proposito, c.rol, c.user_id, c.username
     FROM api_tokens t JOIN cuentas c ON c.id = t.cuenta_id
     WHERE t.token_hash = $1
       AND t.revoked_at IS NULL
       AND (t.expires_at IS NULL OR t.expires_at > now())
       AND c.activo`,
    [hashTokenApi(raw)],
  );
  if (!rows[0]) return null;
  const r = rows[0];
  try {
    await exec('UPDATE api_tokens SET last_used_at = now() WHERE id = $1', [r.id]);
  } catch (e) {
    console.error('last_used_at update (ignored):', e instanceof Error ? e.message : e);
  }
  return {
    tokenId: String(r.id),
    cuentaId: String(r.cuenta_id),
    proposito: r.proposito as PropositoToken,
    rol: r.rol as Rol,
    userId: r.user_id == null ? null : String(r.user_id),
    username: String(r.username),
  };
}

/** Revoke a token by its raw value (idempotent). */
export async function revokeApiToken(exec: QueryExecutor, raw: string): Promise<void> {
  if (!raw?.trim()) return;
  await exec('UPDATE api_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [
    hashTokenApi(raw),
  ]);
}

export interface ParTokens {
  access: TokenEmitido;
  refresh: TokenEmitido;
}

/**
 * Exchange a refresh token for a new access + refresh pair, or null when it is
 * unknown, already used, expired, not a refresh token, or its account is inactive.
 * One statement: the used token is revoked and the pair issued together or not at
 * all, and of two concurrent uses only one finds it unrevoked (the other waits on
 * the row and then matches nothing).
 */
export async function rotarRefreshToken(exec: QueryExecutor, raw: string): Promise<ParTokens | null> {
  if (!raw?.trim()) return null;
  const access = nuevoToken(TTL_POR_DEFECTO.api);
  const refresh = nuevoToken(TTL_POR_DEFECTO.refresh);
  const { rows } = await exec(
    `WITH usado AS (
       UPDATE api_tokens t SET revoked_at = now(), last_used_at = now()
       FROM cuentas c
       WHERE c.id = t.cuenta_id
         AND t.token_hash = $1
         AND t.proposito = 'refresh'
         AND t.revoked_at IS NULL
         AND (t.expires_at IS NULL OR t.expires_at > now())
         AND c.activo
       RETURNING t.cuenta_id
     ), nuevos AS (
       INSERT INTO api_tokens (cuenta_id, token_hash, proposito, expires_at)
       SELECT u.cuenta_id, n.token_hash, n.proposito, n.expires_at
       FROM usado u
       CROSS JOIN (VALUES ($2::text, 'api', $3::timestamptz), ($4::text, 'refresh', $5::timestamptz))
         AS n(token_hash, proposito, expires_at)
       RETURNING 1
     )
     SELECT count(*)::int AS emitidos FROM nuevos`,
    [hashTokenApi(raw), hashTokenApi(access.raw), access.expiresAt, hashTokenApi(refresh.raw), refresh.expiresAt],
  );
  return rows[0]?.emitidos === 2 ? { access, refresh } : null;
}
