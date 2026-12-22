import type { QueryExecutor } from './pool.js';

// ---------------------------------------------------------------------------
// Login accounts. One row per person who can authenticate with a username/email
// and a password: admins (rol='admin', no user_id) and investors (rol='inversionista',
// user_id → users.id). Only the password HASH is stored (see auth/password.ts).
// Nothing is deleted: an account is deactivated (activo=false).
// ---------------------------------------------------------------------------

export const ROLES = ['admin', 'inversionista'] as const;
export type Rol = (typeof ROLES)[number];

export interface Cuenta {
  id: string;
  userId: string | null;
  username: string;
  email: string | null;
  passwordHash: string;
  rol: Rol;
  activo: boolean;
  createdAt: string;
}

export interface NuevaCuenta {
  /** The investor this account belongs to; omit for an admin account. */
  userId?: string | null;
  username: string;
  email?: string | null;
  passwordHash: string;
  rol: Rol;
}

const COLS = 'id, user_id, username, email, password_hash, rol, activo, created_at';

function toCuenta(r: Record<string, unknown>): Cuenta {
  return {
    id: String(r.id),
    userId: r.user_id == null ? null : String(r.user_id),
    username: String(r.username),
    email: r.email == null ? null : String(r.email),
    passwordHash: String(r.password_hash),
    rol: r.rol as Rol,
    activo: r.activo === true,
    createdAt: String(r.created_at ?? ''),
  };
}

/** Register an account. Returns its id. */
export async function crearCuenta(exec: QueryExecutor, c: NuevaCuenta): Promise<string> {
  if (!c.username?.trim()) throw new Error('El usuario es obligatorio');
  if (!ROLES.includes(c.rol)) throw new Error(`rol inválido: ${c.rol}`);
  if (!c.passwordHash?.trim()) throw new Error('La contraseña es obligatoria');
  const { rows } = await exec(
    `INSERT INTO cuentas (user_id, username, email, password_hash, rol) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [c.userId ?? null, c.username, c.email ?? null, c.passwordHash, c.rol],
  );
  return String(rows[0].id);
}

/** Find an active account by username OR email (case-insensitive), preferring a username match. */
export async function getCuentaPorLogin(exec: QueryExecutor, identificador: string): Promise<Cuenta | null> {
  if (!identificador?.trim()) return null;
  const { rows } = await exec(
    `SELECT ${COLS} FROM cuentas
     WHERE activo AND (lower(username) = lower($1) OR lower(email) = lower($1))
     ORDER BY (lower(username) = lower($1)) DESC
     LIMIT 1`,
    [identificador],
  );
  return rows[0] ? toCuenta(rows[0]) : null;
}

export async function getCuentaPorId(exec: QueryExecutor, id: string): Promise<Cuenta | null> {
  const { rows } = await exec(`SELECT ${COLS} FROM cuentas WHERE id = $1`, [id]);
  return rows[0] ? toCuenta(rows[0]) : null;
}

/** The account of one investor (by users.id), or null. */
export async function getCuentaPorUserId(exec: QueryExecutor, userId: string): Promise<Cuenta | null> {
  const { rows } = await exec(`SELECT ${COLS} FROM cuentas WHERE user_id = $1`, [userId]);
  return rows[0] ? toCuenta(rows[0]) : null;
}

/** Replace an account's password hash. */
export async function setPassword(exec: QueryExecutor, id: string, passwordHash: string): Promise<void> {
  if (!passwordHash?.trim()) throw new Error('La contraseña es obligatoria');
  await exec('UPDATE cuentas SET password_hash = $2, updated_at = now() WHERE id = $1', [id, passwordHash]);
}

/** Re-enable a previously deactivated account. */
export async function reactivarCuenta(exec: QueryExecutor, id: string): Promise<void> {
  await exec('UPDATE cuentas SET activo = true, updated_at = now() WHERE id = $1', [id]);
}

/** Deactivate an account so it can no longer log in (kept for the record). */
export async function desactivarCuenta(exec: QueryExecutor, id: string): Promise<void> {
  await exec('UPDATE cuentas SET activo = false, updated_at = now() WHERE id = $1', [id]);
}

/** Every admin account, newest first. */
export async function listarAdmins(exec: QueryExecutor): Promise<Cuenta[]> {
  const { rows } = await exec(`SELECT ${COLS} FROM cuentas WHERE rol = 'admin' ORDER BY created_at DESC`, []);
  return rows.map(toCuenta);
}

/**
 * Ensure the env-seeded global admin exists with the given password, idempotently.
 * Re-running keeps it active and in sync, so rotating the secret rotates the password
 * and an operator can never be locked out while the env vars are set.
 */
export async function upsertAdminGlobal(exec: QueryExecutor, username: string, passwordHash: string): Promise<void> {
  if (!username?.trim() || !passwordHash?.trim()) throw new Error('usuario y contraseña del admin global son obligatorios');
  await exec(
    `INSERT INTO cuentas (user_id, username, password_hash, rol) VALUES (NULL, $1, $2, 'admin')
     ON CONFLICT (lower(username)) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, rol = 'admin', activo = true, updated_at = now()`,
    [username, passwordHash],
  );
}
