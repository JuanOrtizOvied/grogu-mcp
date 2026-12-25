import { itemsToPosiciones } from '../mcp/userContext.js';
import type { PortfolioItem } from '../db/portfolios.js';
import type { ManifestoSnapshot } from '../db/manifestos.js';
import { estructuraPortafolio } from '../domain/estructuraPlantilla.js';
import type { TokenEmitido, PropositoToken, ParTokens } from '../db/apiTokens.js';
import type { TokenIdentidad } from '../db/apiTokens.js';
import type { Cuenta } from '../db/cuentas.js';

// ---------------------------------------------------------------------------
// Business logic for the two services, with dependencies injected so it is unit
// testable without a database:
//   - loginService: username/email + password -> opaque token.
//   - portafolioService: token -> the authenticated investor's portfolio.
// Confidentiality: amounts are never stored, so the portfolio is returned as
// weights (%) only, never absolute figures.
// ---------------------------------------------------------------------------

export interface LoginDeps {
  getCuentaPorLogin: (identificador: string) => Promise<Cuenta | null>;
  verifyPassword: (plain: string, stored: string) => Promise<boolean>;
  issueApiToken: (cuentaId: string, proposito: PropositoToken) => Promise<TokenEmitido>;
}

export interface SesionTokens {
  token: string;
  expiresAt: string | null;
  refreshToken: string;
  refreshExpiresAt: string | null;
}

/** Validate credentials and issue an access + refresh pair, or null when they do not match. */
export async function loginService(
  deps: LoginDeps,
  identificador: string,
  password: string,
): Promise<SesionTokens | null> {
  if (!identificador?.trim() || !password) return null;
  const cuenta = await deps.getCuentaPorLogin(identificador);
  if (!cuenta) return null;
  if (!(await deps.verifyPassword(password, cuenta.passwordHash))) return null;
  const access = await deps.issueApiToken(cuenta.id, 'api');
  const refresh = await deps.issueApiToken(cuenta.id, 'refresh');
  return {
    token: access.raw,
    expiresAt: access.expiresAt,
    refreshToken: refresh.raw,
    refreshExpiresAt: refresh.expiresAt,
  };
}

export interface RefreshDeps {
  /** Atomically revoke the used refresh token and issue a new pair; null when it is not valid. */
  rotarRefresh: (raw: string) => Promise<ParTokens | null>;
}

/**
 * Exchange a valid refresh token for a fresh access + refresh pair. The presented
 * token is ROTATED, so a second use of it fails, also when both arrive at once.
 */
export async function refreshService(deps: RefreshDeps, rawRefresh: string): Promise<RespuestaServicio> {
  const par = await deps.rotarRefresh(rawRefresh);
  if (!par) {
    return { status: 401, body: { error: 'invalid_token', error_description: 'Refresh token ausente, inválido o expirado.' } };
  }
  const { access, refresh } = par;
  return {
    status: 200,
    body: {
      token: access.raw,
      token_type: 'Bearer',
      expira_en: access.expiresAt,
      refresh_token: refresh.raw,
      refresh_expira_en: refresh.expiresAt,
    },
  };
}

export interface LogoutDeps {
  revokeApiToken: (raw: string) => Promise<void>;
}

/**
 * Revoke the presented tokens so a client can log out. Idempotent: 204 also for an
 * already-invalid or unknown token, so we never reveal whether it existed. 503 when
 * the store failed: claiming a logout that did not happen would leave a live session. Pass the refresh token (so it can no longer
 * mint access tokens) and, when available, the current access token.
 */
export async function logoutService(
  deps: LogoutDeps,
  tokens: { refreshToken?: string; accessToken?: string },
): Promise<RespuestaServicio> {
  const toRevoke = [tokens.refreshToken, tokens.accessToken].filter((t): t is string => !!t?.trim());
  const resultados = await Promise.allSettled(toRevoke.map((t) => deps.revokeApiToken(t)));
  const fallo = resultados.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (fallo) {
    console.error('logout: could not revoke:', fallo.reason instanceof Error ? fallo.reason.message : fallo.reason);
    return { status: 503, body: { error: 'server_error', error_description: 'No se pudo cerrar la sesión. Inténtalo de nuevo.' } };
  }
  return { status: 204, body: null };
}

export interface PortafolioDeps {
  verifyApiToken: (raw: string) => Promise<TokenIdentidad | null>;
  getPortfolio: (userId: string) => Promise<{ items: PortfolioItem[]; completo?: boolean | null; version?: number | null } | null>;
}

export interface PosicionApi {
  nombre: string;
  peso_pct: number;
  clase: string;
  geografia: string;
  liquidez: string;
  tema: string | null;
}

export interface RespuestaServicio {
  status: number;
  body: unknown;
}

/** Resolve a token to its investor and return their portfolio (weights only). */
export async function portafolioService(deps: PortafolioDeps, rawToken: string): Promise<RespuestaServicio> {
  const ident = rawToken?.trim() ? await deps.verifyApiToken(rawToken) : null;
  if (!ident) {
    return { status: 401, body: { error: 'invalid_token', error_description: 'Token ausente, inválida o expirada.' } };
  }
  if (ident.proposito !== 'api') {
    return { status: 401, body: { error: 'invalid_token', error_description: 'Usa el token de acceso, no el de refresh.' } };
  }
  if (!ident.userId) {
    return {
      status: 403,
      body: { error: 'forbidden', error_description: 'Esta cuenta no es de un inversionista: no tiene portafolio.' },
    };
  }
  const portfolio = await deps.getPortfolio(ident.userId);
  if (!portfolio) return { status: 200, body: { inversionista: { id: ident.userId }, portafolio: null } };

  const guardadas = itemsToPosiciones(portfolio.items);
  const { categorias, sin_clasificar_pct } = estructuraPortafolio(guardadas);
  const posiciones: PosicionApi[] = guardadas.map((p) => ({
    nombre: p.n,
    peso_pct: p.a,
    clase: p.c,
    geografia: p.g,
    liquidez: p.liq,
    tema: p.t ?? null,
  }));

  return {
    status: 200,
    body: {
      inversionista: { id: ident.userId },
      portafolio: {
        version: portfolio.version ?? null,
        completo: portfolio.completo ?? null,
        // Same sections, lines and labels as the downloadable Excel template.
        categorias,
        sin_clasificar_pct,
        posiciones,
      },
    },
  };
}

export interface ManifiestoDeps {
  verifyApiToken: (raw: string) => Promise<TokenIdentidad | null>;
  getLatestManifesto: (userId: string) => Promise<ManifestoSnapshot | null>;
}

/**
 * Resolve a token to its investor and return the latest version of their
 * manifesto (its 5 sections, plus version and traceability). The manifesto is
 * the investor's own prose, returned only to the holder of their access token;
 * it carries no amounts, so there is nothing confidential to strip.
 */
export async function manifiestoService(deps: ManifiestoDeps, rawToken: string): Promise<RespuestaServicio> {
  const ident = rawToken?.trim() ? await deps.verifyApiToken(rawToken) : null;
  if (!ident) {
    return { status: 401, body: { error: 'invalid_token', error_description: 'Token ausente, inválida o expirada.' } };
  }
  if (ident.proposito !== 'api') {
    return { status: 401, body: { error: 'invalid_token', error_description: 'Usa el token de acceso, no el de refresh.' } };
  }
  if (!ident.userId) {
    return {
      status: 403,
      body: { error: 'forbidden', error_description: 'Esta cuenta no es de un inversionista: no tiene manifiesto.' },
    };
  }
  const snapshot = await deps.getLatestManifesto(ident.userId);
  if (!snapshot) return { status: 200, body: { inversionista: { id: ident.userId }, manifiesto: null } };

  return {
    status: 200,
    body: {
      inversionista: { id: ident.userId },
      manifiesto: {
        version: snapshot.version,
        titulo: snapshot.titulo,
        creado_en: snapshot.createdAt,
        ...(typeof snapshot.portfolioVersion === 'number' ? { version_portafolio: snapshot.portfolioVersion } : {}),
        secciones: snapshot.secciones,
      },
    },
  };
}
