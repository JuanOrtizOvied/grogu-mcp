import type { PortfolioItem } from '../db/portfolios.js';
import type {
  ManifestoSections,
  ManifestoSnapshot,
  ManifestoVersionSummary,
} from '../db/manifestos.js';

/** Persistence operations the MCP tools need, injectable for tests. */
export interface PersistenceDeps {
  upsertUser: (input: { oauth_sub: string; email?: string | null }) => Promise<{ id: string }>;
  logInteraction: (input: { userId: string | null; tool: string; args?: unknown }) => Promise<void>;
  savePortfolio: (userId: string, items: PortfolioItem[]) => Promise<unknown>;
  getPortfolio: (userId: string) => Promise<{ items: PortfolioItem[] } | null>;
  saveManifesto: (
    userId: string,
    m: { titulo?: string | null; secciones: ManifestoSections },
  ) => Promise<{ manifestoId: string; version: number }>;
  getManifesto: (userId: string) => Promise<ManifestoSnapshot | null>;
  listManifestoVersions: (userId: string) => Promise<ManifestoVersionSummary[]>;
  getManifestoVersion: (userId: string, version: number) => Promise<ManifestoSnapshot | null>;
  restoreManifesto: (userId: string, version: number) => Promise<{ version: number }>;
}

/** Minimal view of an MCP tool handler's `extra` argument that we rely on. */
export interface AuthExtra {
  authInfo?: { clientId: string; extra?: Record<string, unknown> };
}

/** Map dashboard positions to persistable portfolio items. */
export function mapPositionsToItems(
  posiciones: Array<{ n: string; a: number; cust?: string }>,
): PortfolioItem[] {
  return posiciones.map((p) => ({
    producto: p.n,
    ticker_isin: null,
    monto: p.a,
    moneda: 'USD',
    custodio: p.cust ?? null,
    metadata: p,
  }));
}

/** Extract the authenticated identity (Auth0 sub + email) from a handler's extra, if any. */
export function authSub(extra: unknown): { sub: string; email?: string } | null {
  const info = (extra as AuthExtra | undefined)?.authInfo;
  if (!info?.clientId) return null;
  const email = info.extra?.email;
  return { sub: info.clientId, email: typeof email === 'string' ? email : undefined };
}

/**
 * Best-effort: upsert the caller and log the tool call. Never throws; returns
 * null when anonymous or when persistence fails, so tools keep working.
 */
export async function recordToolCall(
  deps: PersistenceDeps,
  extra: unknown,
  tool: string,
  args: unknown,
): Promise<{ id: string } | null> {
  const who = authSub(extra);
  if (!who) return null;
  try {
    const user = await deps.upsertUser({ oauth_sub: who.sub, email: who.email });
    await deps.logInteraction({ userId: user.id, tool, args });
    return user;
  } catch (e) {
    console.error('persistence error (ignored):', e instanceof Error ? e.message : e);
    return null;
  }
}
