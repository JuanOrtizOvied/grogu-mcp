import type { Posicion } from './portfolio.js';
import { classifyPositionsToTemplate, type LeafClassifier } from './lookThrough.js';

/**
 * Compute the template-classification updates for stored portfolio items. Shared by the
 * one-off backfill script and the per-investor admin button, so both apply the SAME rule.
 *
 * An item is a CANDIDATE (gets reclassified) unless it is already persisted AND fully
 * resolved (non-empty leaves, nothing unresolved) — or `force` is set. The classifier is
 * run fresh only on the candidates, never on resolved items. Updates are additive: they
 * merge `clasificacionTemplate` + `sinClasificar` into the existing metadata, so callers
 * can UPDATE by id in place (no delete/reinsert, no risk of dropping other fields or items).
 */
export interface ItemMeta {
  id: string;
  metadata: Record<string, unknown> | null;
}

export interface MetaUpdate {
  id: string;
  metadata: Record<string, unknown>;
}

export interface BackfillStats {
  /** How many items were (re)classified this run. */
  candidatos: number;
  /** Of those, how many stayed unresolved (no leaf / leftover slugs). */
  sinResolver: number;
}

const LIQ_VALUES = new Set(['Alta', 'Media', 'Baja']);

/**
 * True for metadata the LIVE app treats as a real position: same contract as
 * itemsToPosiciones (n/c/g/liq present and a positive `peso`). Legacy rows that only
 * carry an absolute `a` (an old monto, confidential) have NO `peso` and are excluded
 * here too — we never read that `a` as a weight. See no-store-montos.
 */
export function isLivePosition(m: Record<string, unknown> | null | undefined): m is Record<string, unknown> {
  return (
    !!m &&
    typeof m === 'object' &&
    typeof m.n === 'string' &&
    typeof m.c === 'string' &&
    typeof m.g === 'string' &&
    typeof m.liq === 'string' &&
    LIQ_VALUES.has(m.liq) &&
    typeof m.peso === 'number' &&
    m.peso > 0
  );
}

/** Reconstruct a minimal Posicion from LIVE item metadata (weight from `peso`, never legacy `a`). */
export function metadataToPosicion(m: Record<string, unknown>): Posicion {
  return {
    n: String(m.n),
    a: m.peso as number,
    c: String(m.c),
    g: String(m.g),
    liq: m.liq as Posicion['liq'],
    sub: (m.sub as string | null) ?? null,
    underlying: m.underlying,
    asset_class: m.asset_class,
  };
}

function storedResolved(m: Record<string, unknown>): boolean {
  const leaves = m.clasificacionTemplate;
  if (!Array.isArray(leaves) || leaves.length === 0) return false;
  const sc = m.sinClasificar;
  return !Array.isArray(sc) || sc.length === 0;
}

export async function computeClasificacionUpdates(
  items: ItemMeta[],
  classify: LeafClassifier,
  crosswalk: Record<string, string>,
  opts: { force?: boolean } = {},
): Promise<{ updates: MetaUpdate[]; stats: BackfillStats }> {
  const pending: Array<{ item: ItemMeta; pos: Posicion }> = [];
  for (const item of items) {
    const m = item.metadata;
    if (!isLivePosition(m)) continue; // skip legacy/dead rows the live app ignores
    if (!opts.force && storedResolved(m)) continue;
    pending.push({ item, pos: metadataToPosicion(m) });
  }
  if (pending.length === 0) return { updates: [], stats: { candidatos: 0, sinResolver: 0 } };

  const cls = await classifyPositionsToTemplate(
    pending.map((p) => p.pos),
    classify,
    crosswalk,
  );

  const updates: MetaUpdate[] = [];
  let sinResolver = 0;
  for (let i = 0; i < cls.length; i++) {
    const m = (pending[i].item.metadata ?? {}) as Record<string, unknown>;
    const c = cls[i];
    if (c.leaves.length === 0 || c.unresolved.length > 0) sinResolver++;
    updates.push({
      id: pending[i].item.id,
      metadata: { ...m, clasificacionTemplate: c.leaves, sinClasificar: c.unresolved },
    });
  }
  return { updates, stats: { candidatos: pending.length, sinResolver } };
}
