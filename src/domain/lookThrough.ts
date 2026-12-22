import type { Posicion } from './portfolio.js';
import { baseDeAsignacion, type DRowFraction } from './actualAllocation.js';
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

/** One template leaf a product maps to, with its portion WITHIN the product (0..1). */
export interface LeafShare {
  dRow: number;
  leafId: string;
  categoria: string;
  rubro: string;
  sub: string;
  portion: number;
}

/** How one stored product was homologated into the Excel template. */
export interface PositionClassification {
  nombre: string;
  /** Portfolio weight (peso %, the stored `a`). */
  peso: number;
  /** Template leaves this product maps to (portions sum to <= 1; < 1 when something is unresolved). */
  leaves: LeafShare[];
  /** Slugs / name this product could not map (for display). */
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
function leafShare(leafId: string, portion: number): LeafShare {
  const leaf = leafById(leafId)!;
  return {
    dRow: leaf.dRow,
    leafId,
    categoria: leaf.categoria,
    rubro: leaf.rubro,
    sub: leaf.sub,
    portion,
  };
}

/**
 * Rebuild a PositionClassification from the homologation PERSISTED on the position
 * (`clasificacionTemplate` + `sinClasificar`, written at save time). Leaf labels are
 * taken canonically from the taxonomy (by leafId), so a template change is reflected;
 * invalid leaf ids are dropped. Returns null when nothing was persisted, so the caller
 * recomputes. No classifier call is made here.
 */
export function storedClassification(p: Posicion): PositionClassification | null {
  const raw = (p as { clasificacionTemplate?: unknown }).clasificacionTemplate;
  if (!Array.isArray(raw)) return null;
  const leaves: LeafShare[] = [];
  for (const e of raw) {
    const leafId = e && typeof e === 'object' ? (e as { leafId?: unknown }).leafId : undefined;
    const portion = Number((e as { portion?: unknown })?.portion);
    if (typeof leafId === 'string' && isValidLeafId(leafId) && Number.isFinite(portion)) {
      leaves.push(leafShare(leafId, portion));
    }
  }
  const sc = (p as { sinClasificar?: unknown }).sinClasificar;
  const unresolved = Array.isArray(sc) ? sc.filter((x): x is string => typeof x === 'string') : [];
  const peso = typeof p.a === 'number' && Number.isFinite(p.a) && p.a > 0 ? p.a : 0;
  return { nombre: p.n, peso, leaves, unresolved };
}

/**
 * True when the position already carries a PERSISTED and fully-resolved classification
 * (non-empty leaves, nothing left unresolved). Looks only at the stored state, never a
 * fresh recompute — the admin button must reflect what is saved, not what could be computed.
 */
export function isStoredResolved(p: Posicion): boolean {
  const s = storedClassification(p);
  return s !== null && s.leaves.length > 0 && s.unresolved.length === 0;
}

/** True when ANY position still needs classifying or saving (drives the admin button). */
export function hayClasificacionPendiente(posiciones: Posicion[]): boolean {
  return posiciones.some((p) => !isStoredResolved(p));
}

/** Classify ONE product into template leaf shares (the per-product primitive). */
async function classifyOne(
  p: Posicion,
  classify: LeafClassifier,
  crosswalk: Record<string, string>,
): Promise<PositionClassification> {
  const peso = typeof p.a === 'number' && Number.isFinite(p.a) && p.a > 0 ? p.a : 0;
  const leaves: LeafShare[] = [];
  const unresolved: string[] = [];
  if (peso <= 0) return { nombre: p.n, peso: 0, leaves, unresolved };

  const valid = (id: string | null | undefined): string | null =>
    typeof id === 'string' && isValidLeafId(id) ? id : null;

  const entries = parseUnderlying(p.underlying).filter((e) => firstSlug(e));
  if (entries.length > 0) {
    const pctTotal = entries.reduce((s, e) => s + pctOf(e), 0);
    for (const e of entries) {
      const slug = firstSlug(e)!;
      const portion = pctTotal > 0 ? pctOf(e) / pctTotal : 1 / entries.length;
      let leafId = valid(crosswalk[slug]);
      if (!leafId) leafId = valid(await classify({ slug, nombre: p.n, clase: p.c }));
      if (leafId) leaves.push(leafShare(leafId, portion));
      else unresolved.push(slug);
    }
    return { nombre: p.n, peso, leaves, unresolved };
  }

  // No usable underlying breakdown: fall back to a valid sub, then to the classifier.
  let leafId = valid(typeof p.sub === 'string' ? p.sub : null);
  if (!leafId) leafId = valid(await classify({ nombre: p.n, clase: p.c }));
  if (leafId) leaves.push(leafShare(leafId, 1));
  else unresolved.push(p.n);
  return { nombre: p.n, peso, leaves, unresolved };
}

/**
 * Homologate each stored product into the Excel template leaves (look-through),
 * keeping per-product attribution so the admin can SHOW how every product was
 * classified. Resolution per product: underlying breakdown via `crosswalk`, then
 * `classify` (LLM) for unmapped slugs; or a valid `sub`; or classify by name/class.
 * Unmapped shares are reported in each product's `unresolved`, never forced onto a
 * wrong leaf. Positions are processed in order (stable for display and aggregation).
 */
export async function classifyPositionsToTemplate(
  posiciones: Posicion[],
  classify: LeafClassifier,
  crosswalk: Record<string, string>,
  opts: { preferStored?: boolean } = {},
): Promise<PositionClassification[]> {
  if (!Array.isArray(posiciones) || posiciones.length === 0) {
    throw new Error('Se necesita al menos una posición para calcular la asignación actual');
  }
  const out: PositionClassification[] = [];
  for (const p of posiciones) {
    // Prefer the homologation already persisted on the position; recompute only when absent.
    const stored = opts.preferStored ? storedClassification(p) : null;
    out.push(stored ?? (await classifyOne(p, classify, crosswalk)));
  }
  return out;
}

/**
 * Aggregate the per-product classification into template rows (dRow -> fraction of
 * the whole portfolio, see baseDeAsignacion). Unresolved slugs/names are deduped in
 * first-seen order.
 */
export function asignacionDesdeClasificacion(
  perPos: PositionClassification[],
  opts: { proporciones?: boolean } = {},
): LookThroughResult {
  const byRow = new Map<number, number>();
  const unresolved: string[] = [];
  const seen = new Set<string>();
  let total = 0;

  for (const pc of perPos) {
    if (pc.peso <= 0) continue;
    total += pc.peso;
    for (const ls of pc.leaves) {
      byRow.set(ls.dRow, (byRow.get(ls.dRow) ?? 0) + pc.peso * ls.portion);
    }
    for (const u of pc.unresolved) {
      if (!seen.has(u)) {
        seen.add(u);
        unresolved.push(u);
      }
    }
  }

  const base = baseDeAsignacion(total, opts.proporciones);
  const rows: DRowFraction[] =
    total > 0
      ? [...byRow.entries()]
          .sort(([a], [b]) => a - b)
          .map(([dRow, amount]) => ({ dRow, fraction: amount / base }))
      : [];

  return { rows, unresolved };
}

/**
 * Classify the positions and aggregate them. Built on {@link classifyPositionsToTemplate}
 * so the Excel and the per-product view share one source of truth.
 */
export async function lookThroughAllocation(
  posiciones: Posicion[],
  classify: LeafClassifier,
  crosswalk: Record<string, string>,
  opts: { preferStored?: boolean; proporciones?: boolean } = {},
): Promise<LookThroughResult> {
  const perPos = await classifyPositionsToTemplate(posiciones, classify, crosswalk, opts);
  return asignacionDesdeClasificacion(perPos, opts);
}
