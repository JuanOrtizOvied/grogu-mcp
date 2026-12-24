import type { QueryExecutor } from './pool.js';
import { tokenToSub } from '../auth/tokenAuth.js';

/**
 * Pre-registered access tokens (the admin allowlist). A token is minted in the
 * admin UI, tied to a real person's identity, and only the DERIVED subject
 * (tok_<sha256>) is stored here — the raw token is NEVER persisted. At /mcp the
 * same subject is looked up to accept or reject a connection and to know who the
 * caller is. Identity (email, etc.) is confidential and never leaves the DB.
 */

export interface AccessTokenIdentity {
  nombre: string;
  apellidos: string;
  /** Optional: bulk rosters may carry only nombre/apellidos. */
  email?: string | null;
  empresa?: string | null;
  notas?: string | null;
}

export interface AccessTokenRow extends AccessTokenIdentity {
  subject: string;
  /** Always a string in a row (empty when the stored email is null). */
  email: string;
  empresa: string | null;
  notas: string | null;
  activo: boolean;
  /** AES-GCM blob of the raw token (recoverable for "copy URL"); null when not stored. */
  token_enc: string | null;
  created_at?: string;
}

const SELECT_COLS =
  'subject, nombre, apellidos, email, empresa, notas, activo, token_enc, created_at';

function toRow(r: Record<string, unknown>): AccessTokenRow {
  return {
    subject: String(r.subject),
    nombre: String(r.nombre ?? ''),
    apellidos: String(r.apellidos ?? ''),
    email: String(r.email ?? ''),
    empresa: r.empresa == null ? null : String(r.empresa),
    notas: r.notas == null ? null : String(r.notas),
    activo: r.activo === true,
    token_enc: r.token_enc == null ? null : String(r.token_enc),
    created_at: r.created_at == null ? undefined : String(r.created_at),
  };
}

/**
 * Register a freshly-minted token's identity. Derives the subject from the raw
 * token (throwing on an invalid token, so junk never creates a row) and stores
 * ONLY that subject — never the raw token. Returns the derived subject.
 */
export async function registerAccessToken(
  exec: QueryExecutor,
  rawToken: string,
  identity: AccessTokenIdentity,
  tokenEnc: string | null = null,
): Promise<string> {
  const subject = tokenToSub(rawToken);
  await exec(
    `INSERT INTO access_tokens (subject, nombre, apellidos, email, empresa, notas, token_enc, activo)
     VALUES ($1, $2, $3, $4, $5, $6, $7, true)`,
    [
      subject,
      identity.nombre,
      identity.apellidos,
      identity.email ?? null,
      identity.empresa ?? null,
      identity.notas ?? null,
      tokenEnc,
    ],
  );
  return subject;
}

/** Look up a registered token by its subject, or null if not registered. */
export async function getAccessToken(
  exec: QueryExecutor,
  subject: string,
): Promise<AccessTokenRow | null> {
  const { rows } = await exec(
    `SELECT ${SELECT_COLS} FROM access_tokens WHERE subject = $1`,
    [subject],
  );
  return rows[0] ? toRow(rows[0]) : null;
}

/** All registered tokens, newest first (no raw token exists to leak). */
export async function listAccessTokens(exec: QueryExecutor): Promise<AccessTokenRow[]> {
  const { rows } = await exec(
    `SELECT ${SELECT_COLS} FROM access_tokens ORDER BY created_at DESC`,
    [],
  );
  return rows.map(toRow);
}

/**
 * Update the identity fields of a registered token (never the token itself, the
 * subject, or its active state). Returns the updated row, or null when the subject
 * is unknown.
 */
export async function updateAccessToken(
  exec: QueryExecutor,
  subject: string,
  identity: AccessTokenIdentity,
): Promise<AccessTokenRow | null> {
  const { rows } = await exec(
    `UPDATE access_tokens SET nombre = $2, apellidos = $3, email = $4, empresa = $5, notas = $6
     WHERE subject = $1
     RETURNING ${SELECT_COLS}`,
    [
      subject,
      identity.nombre,
      identity.apellidos,
      identity.email ?? null,
      identity.empresa ?? null,
      identity.notas ?? null,
    ],
  );
  return rows[0] ? toRow(rows[0]) : null;
}

/** Deactivate a token so /mcp rejects it (identity is kept for the audit trail). */
export async function deactivateAccessToken(
  exec: QueryExecutor,
  subject: string,
): Promise<void> {
  await exec('UPDATE access_tokens SET activo = false WHERE subject = $1', [subject]);
}
