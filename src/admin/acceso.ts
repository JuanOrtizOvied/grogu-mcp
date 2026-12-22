import type { Cuenta, NuevaCuenta } from '../db/cuentas.js';

// ---------------------------------------------------------------------------
// Orchestration for the admin console's access management and login, with its
// collaborators injected so it is unit-testable without a database:
//   - adminLogin / adminSesion: admin login (username+password) and session check,
//     bootstrapping the env-seeded global admin on first successful login.
//   - crearAcceso / resetearAcceso / getAcceso / desactivarAcceso: an investor's
//     login account (used by the auth + portfolio API).
//   - crearAdmin: another admin account.
// A password is only ever returned to the UI once (on create/reset); only its hash
// is stored.
// ---------------------------------------------------------------------------

export interface AccesoDeps {
  getCuentaPorLogin: (identificador: string) => Promise<Cuenta | null>;
  getCuentaPorUserId: (userId: string) => Promise<Cuenta | null>;
  crearCuenta: (c: NuevaCuenta) => Promise<string>;
  setPassword: (cuentaId: string, hash: string) => Promise<void>;
  reactivar: (cuentaId: string) => Promise<void>;
  desactivar: (cuentaId: string) => Promise<void>;
  verifyPassword: (plain: string, stored: string) => Promise<boolean>;
  hashPassword: (plain: string) => Promise<string>;
  upsertAdminGlobal: (username: string, passwordHash: string) => Promise<void>;
  issueSession: (cuentaId: string) => Promise<string>;
  verifyApiToken: (raw: string) => Promise<{ rol: string; username: string } | null>;
  generarPassword: () => string;
  /** The env-seeded global admin, if configured. */
  env: { adminUsername?: string; adminPassword?: string };
}

/** Timing-safe-ish compare for the env bootstrap password (both are server-side secrets). */
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Validate admin credentials; returns a raw session token, or null. */
export async function adminLogin(deps: AccesoDeps, identificador: string, password: string): Promise<string | null> {
  if (!identificador?.trim() || !password) return null;
  const cuenta = await deps.getCuentaPorLogin(identificador);
  if (cuenta && cuenta.rol === 'admin' && (await deps.verifyPassword(password, cuenta.passwordHash))) {
    return deps.issueSession(cuenta.id);
  }
  // Bootstrap (or re-sync) the env-seeded global admin on a matching login.
  const { adminUsername, adminPassword } = deps.env;
  if (
    adminUsername &&
    adminPassword &&
    iguales(identificador.trim(), adminUsername) &&
    iguales(password, adminPassword)
  ) {
    await deps.upsertAdminGlobal(adminUsername, await deps.hashPassword(adminPassword));
    const admin = await deps.getCuentaPorLogin(adminUsername);
    if (admin) return deps.issueSession(admin.id);
  }
  return null;
}

/** Resolve a session token to the signed-in admin, or null for a non-admin/invalid token. */
export async function adminSesion(deps: AccesoDeps, rawToken: string): Promise<{ username: string } | null> {
  const ident = await deps.verifyApiToken(rawToken);
  return ident && ident.rol === 'admin' ? { username: ident.username } : null;
}

/** Create (or re-enable + reset) an investor's login account. Returns the one-time password. */
export async function crearAcceso(
  deps: AccesoDeps,
  userId: string,
  input: { username?: string; password?: string },
): Promise<{ username: string; password: string }> {
  const password = input.password?.trim() || deps.generarPassword();
  const hash = await deps.hashPassword(password);
  const existente = await deps.getCuentaPorUserId(userId);
  if (existente) {
    await deps.setPassword(existente.id, hash);
    await deps.reactivar(existente.id);
    return { username: existente.username, password };
  }
  const username = (input.username ?? '').trim();
  if (!username) throw new Error('El usuario es obligatorio');
  const email = username.includes('@') ? username : null;
  await deps.crearCuenta({ userId, username, email, passwordHash: hash, rol: 'inversionista' });
  return { username, password };
}

/** Reset an investor's password; null when they have no account. */
export async function resetearAcceso(deps: AccesoDeps, userId: string): Promise<{ username: string; password: string } | null> {
  const existente = await deps.getCuentaPorUserId(userId);
  if (!existente) return null;
  const password = deps.generarPassword();
  await deps.setPassword(existente.id, await deps.hashPassword(password));
  await deps.reactivar(existente.id);
  return { username: existente.username, password };
}

/** The investor's account for display, or null. */
export async function getAcceso(
  deps: AccesoDeps,
  userId: string,
): Promise<{ username: string; email: string | null; activo: boolean } | null> {
  const c = await deps.getCuentaPorUserId(userId);
  return c ? { username: c.username, email: c.email, activo: c.activo } : null;
}

/** Deactivate an investor's account (kept, never deleted). */
export async function desactivarAcceso(deps: AccesoDeps, userId: string): Promise<void> {
  const c = await deps.getCuentaPorUserId(userId);
  if (c) await deps.desactivar(c.id);
}

/** Create another admin account. */
export async function crearAdmin(
  deps: AccesoDeps,
  input: { username: string; email?: string | null; password: string },
): Promise<void> {
  if (!input.username?.trim() || !input.password) throw new Error('Usuario y contraseña son obligatorios');
  await deps.crearCuenta({
    username: input.username.trim(),
    email: input.email ?? null,
    passwordHash: await deps.hashPassword(input.password),
    rol: 'admin',
  });
}
