import type { PortfolioItem } from '../db/portfolios.js';
import { LIQUIDEZ_VALIDA, relativeWeight, type Posicion } from '../domain/portfolio.js';
import { redactarPosicion } from '../domain/montos.js';
import type { PositionClassification } from '../domain/lookThrough.js';
import type {
  ManifestoSections,
  ManifestoSnapshot,
  ManifestoVersionSummary,
} from '../db/manifestos.js';
import type { CanonSearchResult } from '../db/canonSearch.js';
import type { Conversacion, TurnoPlan } from '../domain/manifiestoConversacion.js';

/** Persistence operations the MCP tools need, injectable for tests. */
export interface PersistenceDeps {
  upsertUser: (input: { oauth_sub: string; email?: string | null }) => Promise<{ id: string }>;
  logInteraction: (input: { userId: string | null; tool: string; args?: unknown }) => Promise<string | null>;
  saveInteractionResult: (interactionId: string, resultado: unknown) => Promise<void>;
  savePortfolio: (userId: string, items: PortfolioItem[], completo: boolean | null) => Promise<unknown>;
  getPortfolio: (userId: string) => Promise<{ items: PortfolioItem[]; completo?: boolean | null; version?: number | null } | null>;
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
      LIQUIDEZ_VALIDA.has(m.liq) &&
      typeof m.peso === 'number' &&
      m.peso > 0
    ) {
      // Reconstruct `a` from the weight; never read a legacy absolute `a`.
      const { peso, a: _legacy, ...rest } = m as Record<string, unknown> & { peso: number };
      out.push(redactarPosicion({ ...rest, a: peso } as unknown as Posicion));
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

/** The caller, plus the log entry of this call when it could be written. */
export interface LoggedUser {
  id: string;
  interactionId?: string;
}

/**
 * Upsert the caller and log the tool call. Never throws; returns null when anonymous
 * or when the account cannot be read (see avisoSinUsuario). A failed log entry is
 * ignored: it must not stop the person from saving their work.
 */
export async function recordToolCall(
  deps: PersistenceDeps,
  extra: unknown,
  tool: string,
  args: unknown,
): Promise<LoggedUser | null> {
  const who = authSub(extra);
  if (!who) return null;
  let user: { id: string };
  try {
    user = await deps.upsertUser({ oauth_sub: who.sub, email: who.email });
  } catch (e) {
    console.error('upsertUser error:', e instanceof Error ? e.message : e);
    return null;
  }
  try {
    const interactionId = await deps.logInteraction({ userId: user.id, tool, args });
    if (interactionId) return { ...user, interactionId };
  } catch (e) {
    console.error('logInteraction error (ignored):', e instanceof Error ? e.message : e);
  }
  return user;
}

/** Attach the outcome to the logged call. Never throws: it must not break the answer. */
export async function guardarResultado(
  deps: PersistenceDeps,
  user: LoggedUser | null,
  resultado: unknown,
): Promise<void> {
  if (!user?.interactionId) return;
  try {
    await deps.saveInteractionResult(user.interactionId, resultado);
  } catch (e) {
    console.error('saveInteractionResult error (ignored):', e instanceof Error ? e.message : e);
  }
}

const MAX_TEXTO_FICHA = 300;

/** What is kept of a canon search: enough to recognize each ficha shown, not a copy of it. */
export function resumenCanon(r: CanonSearchResult): { fichas: Array<{ estado: string; score: number; texto: string }> } {
  return {
    fichas: r.candidatos.map((c) => {
      const texto = c.content ?? '';
      return {
        estado: c.estado,
        score: c.score,
        texto: texto.length > MAX_TEXTO_FICHA ? texto.slice(0, MAX_TEXTO_FICHA) + '…' : texto,
      };
    }),
  };
}

/** Tool result when recordToolCall gave no user: not signed in, or a temporary failure. */
export function avisoSinUsuario(
  extra: unknown,
  anonimo = 'No hay identidad disponible: el usuario no está autenticado.',
): { content: Array<{ type: 'text'; text: string }>; isError?: boolean } {
  if (!authSub(extra)) return { content: [{ type: 'text', text: anonimo }] };
  return {
    content: [{ type: 'text', text: 'No se pudo acceder a la cuenta en este momento, así que no se hizo nada. Vuelve a intentarlo en unos segundos.' }],
    isError: true,
  };
}
