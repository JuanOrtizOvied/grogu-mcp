import { itemsToPosiciones } from '../mcp/userContext.js';
import type { PortfolioItem } from '../db/portfolios.js';
import type { TokenEmitido } from '../db/apiTokens.js';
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
  issueApiToken: (cuentaId: string) => Promise<TokenEmitido>;
}

/** Validate credentials and issue a token, or null when they do not match. */
export async function loginService(
  deps: LoginDeps,
  identificador: string,
  password: string,
): Promise<{ token: string; expiresAt: string | null } | null> {
  if (!identificador?.trim() || !password) return null;
  const cuenta = await deps.getCuentaPorLogin(identificador);
  if (!cuenta) return null;
  if (!(await deps.verifyPassword(password, cuenta.passwordHash))) return null;
  const { raw, expiresAt } = await deps.issueApiToken(cuenta.id);
  return { token: raw, expiresAt };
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
  if (!ident.userId) {
    return {
      status: 403,
      body: { error: 'forbidden', error_description: 'Esta cuenta no es de un inversionista: no tiene portafolio.' },
    };
  }
  const portfolio = await deps.getPortfolio(ident.userId);
  if (!portfolio) return { status: 200, body: { inversionista: { id: ident.userId }, portafolio: null } };

  const posiciones: PosicionApi[] = itemsToPosiciones(portfolio.items).map((p) => ({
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
        posiciones,
      },
    },
  };
}
