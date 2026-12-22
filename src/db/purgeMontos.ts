import type { QueryExecutor } from './pool.js';
import { relativeWeight } from '../mcp/userContext.js';
import { redactarDescripcion } from '../domain/montos.js';
import { sanitizeArgs } from './interactions.js';
import { montoLegado } from './portfolios.js';

/**
 * Remove montos already stored in the grogu DB: amount fields (follow-up to the
 * no-store-montos feature) and amounts written inside a position description.
 * Amounts are confidential and must not be kept.
 *
 * Takes an injectable executor so it is unit-testable and so the runner can wrap
 * everything in a single transaction. Idempotent: re-running changes nothing.
 */

/** Wrap an executor so the purge only counts: reads go through, updates are skipped. */
export const soloContar =
  (exec: QueryExecutor): QueryExecutor =>
  async (sql, params) =>
    /^\s*update/i.test(sql) ? { rows: [] } : exec(sql, params);

/** True when a position (or item metadata) has an amount written in its description. */
function descripcionConMonto(p: unknown): boolean {
  return redactarDescripcion(p as { d?: unknown } | null)?.d !== (p as { d?: unknown } | null)?.d;
}

/**
 * portfolio_items: backfill each item's weight (peso, %) from its existing
 * amount, then null the monto column, drop `a` from metadata and clean the
 * description. Returns the number of rows updated.
 */
export async function purgePortfolioMontos(exec: QueryExecutor): Promise<number> {
  const { rows } = await exec('SELECT id, portfolio_id, monto, metadata FROM portfolio_items', []);

  const totals = new Map<unknown, number>();
  for (const r of rows) {
    totals.set(r.portfolio_id, (totals.get(r.portfolio_id) ?? 0) + montoLegado(r));
  }

  let count = 0;
  for (const r of rows) {
    const m = r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : null;
    const hasA = m != null && 'a' in m;
    const hasMonto = r.monto != null;
    const soloDescripcion = !hasA && !hasMonto;
    if (soloDescripcion && !descripcionConMonto(m)) continue; // already purged
    if (soloDescripcion) {
      await exec('UPDATE portfolio_items SET metadata = $2 WHERE id = $1', [r.id, JSON.stringify(redactarDescripcion(m))]);
      count++;
      continue;
    }

    const peso = relativeWeight(montoLegado(r), totals.get(r.portfolio_id) ?? 0);
    let newMeta: unknown = m;
    if (m) {
      const { a: _a, ...rest } = m;
      newMeta = redactarDescripcion({ ...rest, peso });
    }
    await exec('UPDATE portfolio_items SET monto = NULL, metadata = $2 WHERE id = $1', [
      r.id,
      newMeta == null ? null : JSON.stringify(newMeta),
    ]);
    count++;
  }
  return count;
}

/** portfolio_versions: clean the descriptions kept in history. Returns rows updated. */
export async function purgeVersionMontos(exec: QueryExecutor): Promise<number> {
  const { rows } = await exec('SELECT id, items FROM portfolio_versions', []);
  let count = 0;
  for (const r of rows) {
    const items = Array.isArray(r.items) ? (r.items as Array<{ metadata?: unknown }>) : [];
    if (!items.some((it) => descripcionConMonto(it?.metadata))) continue;
    const limpios = items.map((it) => ({ ...it, metadata: redactarDescripcion(it.metadata) }));
    await exec('UPDATE portfolio_versions SET items = $2::jsonb WHERE id = $1', [r.id, JSON.stringify(limpios)]);
    count++;
  }
  return count;
}

/**
 * interactions: strip a/monto and description amounts from every position in any logged `posiciones`
 * array (via the same sanitizeArgs used at write time). Returns rows updated.
 */
export async function purgeInteractionMontos(exec: QueryExecutor): Promise<number> {
  const { rows } = await exec('SELECT id, args FROM interactions WHERE args IS NOT NULL', []);

  let count = 0;
  for (const r of rows) {
    const args = r.args;
    if (!args || typeof args !== 'object' || Array.isArray(args)) continue;
    const pos = (args as Record<string, unknown>).posiciones;
    if (!Array.isArray(pos)) continue;
    const needs = pos.some(
      (p) => p && typeof p === 'object' && !Array.isArray(p) && ('a' in p || 'monto' in p || descripcionConMonto(p)),
    );
    if (!needs) continue;
    await exec('UPDATE interactions SET args = $2 WHERE id = $1', [r.id, JSON.stringify(sanitizeArgs(args))]);
    count++;
  }
  return count;
}

/** Run every purge. Counts are rows with something to clean. */
export async function purgeAllMontos(
  exec: QueryExecutor,
): Promise<{ portfolioItems: number; portfolioVersions: number; interactions: number }> {
  const portfolioItems = await purgePortfolioMontos(exec);
  const portfolioVersions = await purgeVersionMontos(exec);
  const interactions = await purgeInteractionMontos(exec);
  return { portfolioItems, portfolioVersions, interactions };
}
