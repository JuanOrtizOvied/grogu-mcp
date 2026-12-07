import type { QueryExecutor } from './pool.js';
import { relativeWeight } from '../mcp/userContext.js';
import { sanitizeArgs } from './interactions.js';

/**
 * One-off migration: remove montos already stored in the grogu DB (follow-up to
 * the no-store-montos feature). Amounts are confidential and must not be kept.
 *
 * Takes an injectable executor so it is unit-testable and so the runner can wrap
 * everything in a single transaction. Idempotent: re-running changes nothing.
 */

/** The confidential amount of a stored item: metadata.a, else the monto column. */
function amountOf(row: Record<string, unknown>): number {
  const m = row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : null;
  const raw = m && typeof m.a === 'number' ? m.a : Number(row.monto);
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/**
 * portfolio_items: backfill each item's weight (peso, %) from its existing
 * amount, then null the monto column and drop `a` from metadata. Returns the
 * number of rows updated.
 */
export async function purgePortfolioMontos(exec: QueryExecutor): Promise<number> {
  const { rows } = await exec('SELECT id, portfolio_id, monto, metadata FROM portfolio_items', []);

  const totals = new Map<unknown, number>();
  for (const r of rows) {
    totals.set(r.portfolio_id, (totals.get(r.portfolio_id) ?? 0) + amountOf(r));
  }

  let count = 0;
  for (const r of rows) {
    const m = r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : null;
    const hasA = m != null && 'a' in m;
    const hasMonto = r.monto != null;
    if (!hasA && !hasMonto) continue; // already purged

    const peso = relativeWeight(amountOf(r), totals.get(r.portfolio_id) ?? 0);
    let newMeta: unknown = m;
    if (m) {
      const { a: _a, ...rest } = m;
      newMeta = { ...rest, peso };
    }
    await exec('UPDATE portfolio_items SET monto = NULL, metadata = $2 WHERE id = $1', [
      r.id,
      newMeta == null ? null : JSON.stringify(newMeta),
    ]);
    count++;
  }
  return count;
}

/**
 * interactions: strip a/monto from every position in any logged `posiciones`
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
      (p) => p && typeof p === 'object' && !Array.isArray(p) && ('a' in p || 'monto' in p),
    );
    if (!needs) continue;
    await exec('UPDATE interactions SET args = $2 WHERE id = $1', [r.id, JSON.stringify(sanitizeArgs(args))]);
    count++;
  }
  return count;
}

/** Run both purges. Counts are informational. */
export async function purgeAllMontos(
  exec: QueryExecutor,
): Promise<{ portfolioItems: number; interactions: number }> {
  const portfolioItems = await purgePortfolioMontos(exec);
  const interactions = await purgeInteractionMontos(exec);
  return { portfolioItems, interactions };
}
