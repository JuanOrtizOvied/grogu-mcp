import type { PortfolioItem } from '../db/portfolios.js';
import type { Posicion } from '../domain/portfolio.js';
import { redactarDescripcion } from '../domain/montos.js';
import type { PositionClassification } from '../domain/lookThrough.js';
import type {
  ManifestoSections,
  ManifestoSnapshot,
  ManifestoVersionSummary,
} from '../db/manifestos.js';
import type { Conversacion, TurnoPlan } from '../domain/manifiestoConversacion.js';

/** Persistence operations the MCP tools need, injectable for tests. */
export interface PersistenceDeps {
  upsertUser: (input: { oauth_sub: string; email?: string | null }) => Promise<{ id: string }>;
  logInteraction: (input: { userId: string | null; tool: string; args?: unknown }) => Promise<void>;
  savePortfolio: (userId: string, items: PortfolioItem[], completo: boolean | null) => Promise<unknown>;
  getPortfolio: (userId: string) => Promise<{ items: PortfolioItem[]; completo?: boolean | null } | null>;
  saveManifesto: (
    userId: string,
    m: { titulo?: string | null; secciones: ManifestoSections },
  ) => Promise<{ manifestoId: string; version: number }>;
  getManifesto: (userId: string) => Promise<ManifestoSnapshot | null>;
  listManifestoVersions: (userId: string) => Promise<ManifestoVersionSummary[]>;
  getManifestoVersion: (userId: string, version: number) => Promise<ManifestoSnapshot | null>;
  restoreManifesto: (userId: string, version: number) => Promise<{ version: number }>;
  getConversation: (userId: string) => Promise<Conversacion>;
  applyTurnPlan: (userId: string, plan: TurnoPlan) => Promise<void>;
}

/** Minimal view of an MCP tool handler's `extra` argument that we rely on. */
export interface AuthExtra {
  authInfo?: { clientId: string; extra?: Record<string, unknown> };
}

/**
 * A position's relative weight (%) within its portfolio. Single source of truth
 * for the `peso` we persist instead of the confidential amount. Returns 0 when
 * the total is 0 or the amount is not a positive finite number.
 */
export function relativeWeight(a: unknown, total: number): number {
  if (!(total > 0) || !(typeof a === 'number' && Number.isFinite(a) && a > 0)) return 0;
  return Math.round((a / total) * 100 * 10000) / 10000;
}

/**
 * Map dashboard positions to persistable portfolio items.
 *
 * CONFIDENTIALITY: the amount (`a`, USD) is NEVER persisted — not as the `monto`
 * column, not inside `metadata`. We store only the relative weight (`peso`, %),
 * so a reloaded portfolio can show proportions but never an absolute USD figure.
 * The live dashboard still shows real amounts from the data the client sends
 * in-session; those just never reach the database.
 *
 * With `proporciones`, `a` already is a weight and is stored exactly as given.
 */
export function mapPositionsToItems(
  posiciones: Array<{ n: string; a: number; cust?: string }>,
  opts: { proporciones?: boolean } = {},
): PortfolioItem[] {
  const total = posiciones.reduce(
    (s, p) => s + (typeof p.a === 'number' && Number.isFinite(p.a) && p.a > 0 ? p.a : 0),
    0,
  );
  return posiciones.map((p) => {
    // Drop the amount; keep every other position field; add the relative weight.
    const { a: _a, ...sinMonto } = p as Record<string, unknown> & { a?: number };
    return {
      producto: p.n,
      ticker_isin: null,
      monto: null,
      moneda: 'USD',
      custodio: p.cust ?? null,
      metadata: { ...sinMonto, peso: opts.proporciones ? p.a : relativeWeight(p.a, total) },
    };
  });
}

/**
 * Persist the Excel-template homologation alongside each product: writes the
 * look-through leaves (categoría/rubro/subcategoría + portion) into
 * `metadata.clasificacionTemplate` and anything unmapped into `metadata.sinClasificar`.
 * Items and `cls` are aligned 1:1 by index (both derive from the same positions, in
 * order). If the lengths disagree, the items are returned untouched so a mismatch
 * never corrupts the stored portfolio. No montos are involved.
 */
export function mergeClasificacion(
  items: PortfolioItem[],
  cls: PositionClassification[],
): PortfolioItem[] {
  if (items.length !== cls.length) return items;
  return items.map((it, i) => ({
    ...it,
    metadata: {
      ...((it.metadata as Record<string, unknown> | null | undefined) ?? {}),
      clasificacionTemplate: cls[i].leaves,
      sinClasificar: cls[i].unresolved,
    },
  }));
}

const LIQ_VALUES = new Set(['Alta', 'Media', 'Baja']);

/**
 * Rebuild dashboard positions from saved portfolio items. The position (minus
 * its amount) is stored in each item's `metadata`, with the relative weight in
 * `peso` (see mapPositionsToItems). We reconstruct `a` FROM `peso`, so a reloaded
 * portfolio renders proportions (weights sum to ~100) — never an absolute USD
 * amount. A legacy row's `a` is deliberately IGNORED so stored montos never
 * surface; amounts written in an old description are redacted here too. Items lacking a required field (n, c, g, liq) or a positive `peso`
 * are skipped, since the panel cannot render them.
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
      typeof m.g === 'string' &&
      typeof m.liq === 'string' &&
      LIQ_VALUES.has(m.liq) &&
      typeof m.peso === 'number' &&
      m.peso > 0
    ) {
      // Reconstruct `a` from the weight; never read a legacy absolute `a`.
      const { peso, a: _legacy, ...rest } = m as Record<string, unknown> & { peso: number };
      out.push(redactarDescripcion({ ...rest, a: peso } as unknown as Posicion));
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
