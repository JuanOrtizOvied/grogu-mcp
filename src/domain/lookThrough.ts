import type { Posicion } from './portfolio.js';
import type { DRowFraction } from './actualAllocation.js';
import { leafById, isValidLeafId } from './taxonomy.js';

/**
 * Resolve an underlying slug (or a whole product) the deterministic crosswalk could
 * not map into a taxonomy leaf id. Returns a valid leaf id, or null when it cannot
 * classify. Injected so the domain stays pure; the real one is LLM-backed (see T2).
 */
export type LeafClassifier = (input: {
  slug?: string;
  nombre: string;
  clase?: string;
}) => Promise<string | null>;

export interface LookThroughResult {
  /** Template rows (dRow -> fraction of the whole portfolio), ascending by dRow. */
  rows: DRowFraction[];
  /** Slugs / product names that could not be mapped (deduped, in first-seen order). */
  unresolved: string[];
}

interface UnderlyingEntry {
  slugs?: unknown;
  percentage?: unknown;
}

/** Parse a boba underlying breakdown given as an array or a JSON string. */
function parseUnderlying(raw: unknown): UnderlyingEntry[] {
  let arr: unknown = raw;
  if (typeof arr === 'string') {
    try {
      arr = JSON.parse(arr);
    } catch {
      return [];
    }
  }
  return Array.isArray(arr) ? (arr as UnderlyingEntry[]) : [];
}

function firstSlug(e: UnderlyingEntry): string | null {
  if (Array.isArray(e.slugs) && typeof e.slugs[0] === 'string' && e.slugs[0].trim()) {
    return e.slugs[0].trim();
  }
  return null;
}

function pctOf(e: UnderlyingEntry): number {
  const n = Number(e.percentage);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Homologate stored positions into template rows with a LOOK-THROUGH split: each
 * position is spread across the leaves of its boba `underlying` breakdown by their
 * percentages. Slugs the `crosswalk` cannot map are sent to `classify` (LLM fallback);
 * still-unmapped shares are left unallocated and reported in `unresolved` (never mapped
 * to a wrong row), so column D may legitimately sum to < 100%.
 *
 * Resolution order per position:
 *   1. underlying breakdown -> crosswalk, then classifier for unmapped slugs;
 *   2. no underlying but a valid `sub` -> 100% to that leaf;
 *   3. neither -> classify the product by name/class.
 *
 * Fractions are over the grand total of all position weights (`a`, the stored peso).
 */
export async function lookThroughAllocation(
  posiciones: Posicion[],
  classify: LeafClassifier,
  crosswalk: Record<string, string>,
): Promise<LookThroughResult> {
  if (!Array.isArray(posiciones) || posiciones.length === 0) {
    throw new Error('Se necesita al menos una posición para calcular la asignación actual');
  }

  const byRow = new Map<number, number>();
  const unresolved: string[] = [];
  const seen = new Set<string>();
  let total = 0;

  const markUnresolved = (key: string) => {
    if (!seen.has(key)) {
      seen.add(key);
      unresolved.push(key);
    }
  };

  const toLeaf = (id: string | null | undefined): number | null => {
    if (typeof id !== 'string' || !isValidLeafId(id)) return null;
    return leafById(id)!.dRow;
  };

  const addShare = (dRow: number, amount: number) => {
    byRow.set(dRow, (byRow.get(dRow) ?? 0) + amount);
  };

  for (const p of posiciones) {
    const weight = typeof p.a === 'number' && Number.isFinite(p.a) && p.a > 0 ? p.a : 0;
    if (weight <= 0) continue;
    total += weight;

    const entries = parseUnderlying(p.underlying).filter((e) => firstSlug(e));
    if (entries.length > 0) {
      const pctTotal = entries.reduce((s, e) => s + pctOf(e), 0);
      for (const e of entries) {
        const slug = firstSlug(e)!;
        const portion = pctTotal > 0 ? pctOf(e) / pctTotal : 1 / entries.length;
        const share = weight * portion;
        let dRow = toLeaf(crosswalk[slug]);
        if (dRow === null) dRow = toLeaf(await classify({ slug, nombre: p.n, clase: p.c }));
        if (dRow === null) markUnresolved(slug);
        else addShare(dRow, share);
      }
      continue;
    }

    // No usable underlying breakdown: fall back to a valid sub, then to the classifier.
    let dRow = toLeaf(typeof p.sub === 'string' ? p.sub : null);
    if (dRow === null) dRow = toLeaf(await classify({ nombre: p.n, clase: p.c }));
    if (dRow === null) markUnresolved(p.n);
    else addShare(dRow, weight);
  }

  const rows: DRowFraction[] =
    total > 0
      ? [...byRow.entries()]
          .sort(([a], [b]) => a - b)
          .map(([dRow, amount]) => ({ dRow, fraction: amount / total }))
      : [];

  return { rows, unresolved };
}
