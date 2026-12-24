import type { Cuenta, NuevaCuenta } from '../db/cuentas.js';

// ---------------------------------------------------------------------------
// Orchestration for the admin console's access management and login, with its
// collaborators injected so it is unit-testable without a database:
//   - adminLogin / adminSesion: admin login (username+password) and session check.
//     Admins are rows in `cuentas`; the first one is inserted directly in the
//     database (see DEPLOY.md), never seeded from the environment.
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
  /** Atomically set the password, re-enable the account and revoke all its tokens. */
  restablecer: (cuentaId: string, hash: string) => Promise<void>;
  desactivar: (cuentaId: string) => Promise<void>;
  verifyPassword: (plain: string, stored: string) => Promise<boolean>;
  hashPassword: (plain: string) => Promise<string>;
  issueSession: (cuentaId: string) => Promise<string>;
  verifyApiToken: (raw: string) => Promise<{ rol: string; username: string } | null>;
  generarPassword: () => string;
}

/**
 * Validate admin credentials against `cuentas`; returns a raw session token, or null.
 * The caller shows one generic message for every rejection; the reason goes only to the
 * log, without the username or password.
 */
export async function adminLogin(deps: AccesoDeps, identificador: string, password: string): Promise<string | null> {
  if (!identificador?.trim() || !password) return null;
  const cuenta = await deps.getCuentaPorLogin(identificador);
  const motivo = !cuenta
    ? 'no active account'
    : cuenta.rol !== 'admin'
      ? 'the account is not an admin'
      : !(await deps.verifyPassword(password, cuenta.passwordHash))
        ? 'the password does not verify'
        : null;
  if (!cuenta || motivo) {
    console.warn(`admin login rejected: ${motivo}`);
    return null;
  }
  return deps.issueSession(cuenta.id);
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
    await deps.restablecer(existente.id, hash);
    return { username: existente.username, password };
  }
  const username = (input.username ?? '').trim();
  if (!username) throw new Error('El usuario es obligatorio');
  const email = username.includes('@') ? username : null;
  await deps.crearCuenta({ userId, username, email, passwordHash: hash, rol: 'inversionista' });
  return { username, password };
}

export interface InversionistaBasico {
  userId: string;
  nombre: string;
  email: string | null;
}

export interface ResultadoMasivo {
  creados: { userId: string; nombre: string; username: string; password: string }[];
  omitidos: { userId: string; nombre: string; motivo: string }[];
}

/**
 * Create a login account for every investor that does not have one yet, using their
 * email as username and a generated password. Investors that already have an account
 * are left untouched; those without an email are skipped (no username to use). Each
 * one is independent: a failure on one is reported and never aborts the rest. Returns
 * the one-time passwords of the accounts created.
 */
export async function crearAccesosFaltantes(
  deps: AccesoDeps,
  inversionistas: InversionistaBasico[],
): Promise<ResultadoMasivo> {
  const creados: ResultadoMasivo['creados'] = [];
  const omitidos: ResultadoMasivo['omitidos'] = [];
  for (const inv of inversionistas) {
    const { userId, nombre } = inv;
    if (await deps.getCuentaPorUserId(userId)) {
      omitidos.push({ userId, nombre, motivo: 'ya tiene acceso' });
      continue;
    }
    if (!inv.email?.trim()) {
      omitidos.push({ userId, nombre, motivo: 'sin email para usar como usuario' });
      continue;
    }
    try {
      const cred = await crearAcceso(deps, userId, { username: inv.email });
      creados.push({ userId, nombre, username: cred.username, password: cred.password });
    } catch (e) {
      omitidos.push({ userId, nombre, motivo: `error: ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  return { creados, omitidos };
}

/** Reset an investor's password; null when they have no account. */
export async function resetearAcceso(deps: AccesoDeps, userId: string): Promise<{ username: string; password: string } | null> {
  const existente = await deps.getCuentaPorUserId(userId);
  if (!existente) return null;
  const password = deps.generarPassword();
  await deps.restablecer(existente.id, await deps.hashPassword(password));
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
