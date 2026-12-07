import type { PortfolioItem } from '../db/portfolios.js';
import type { Posicion } from '../domain/portfolio.js';
import type {
  ManifestoSections,
  ManifestoSnapshot,
  ManifestoVersionSummary,
} from '../db/manifestos.js';
import type { InterviewState, InterviewTurn, PendingQuestion } from '../db/manifestoInterview.js';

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
  getInterview: (userId: string) => Promise<InterviewState | null>;
  saveInterview: (
    userId: string,
    state: { answers: InterviewTurn[]; pending: PendingQuestion | null },
  ) => Promise<InterviewState>;
  resetInterview: (userId: string) => Promise<void>;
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

const LIQ_VALUES = new Set(['Alta', 'Media', 'Baja']);

/**
 * Rebuild full dashboard positions from saved portfolio items. The complete
 * position object is stored in each item's `metadata` (see mapPositionsToItems),
 * so this is the inverse. Items whose metadata lacks a field the dashboard
 * requires (n, c, a, g, liq) are skipped, since the panel cannot render them.
 */
export function itemsToPosiciones(items: PortfolioItem[]): Posicion[] {
  const out: Posicion[] = [];
  for (const it of items) {
    const m = it.metadata as Record<string, unknown> | null | undefined;
    if (
      m &&
      typeof m === 'object' &&
      typeof m.n === 'string' &&
      typeof m.c === 'string' &&
      typeof m.a === 'number' &&
      typeof m.g === 'string' &&
      typeof m.liq === 'string' &&
      LIQ_VALUES.has(m.liq)
    ) {
      out.push(m as unknown as Posicion);
    }
  }
  return out;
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
