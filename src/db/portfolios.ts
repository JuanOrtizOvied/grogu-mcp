import type { QueryExecutor } from './pool.js';

export interface PortfolioItem {
  producto: string;
  ticker_isin?: string | null;
  monto?: number | null;
  moneda?: string | null;
  custodio?: string | null;
  metadata?: unknown;
}

const UPSERT_PORTFOLIO_SQL = `INSERT INTO portfolios (user_id, name) VALUES ($1, $2)
ON CONFLICT (user_id, name) DO UPDATE SET updated_at = now()
RETURNING id`;

const INSERT_ITEM_SQL = `INSERT INTO portfolio_items (portfolio_id, producto, ticker_isin, monto, moneda, custodio, metadata)
VALUES ($1, $2, $3, $4, $5, $6, $7)`;

/**
 * Replace the user's named portfolio with the given items.
 * NOTE: this issues several statements and is NOT wrapped in a transaction yet;
 * atomicity (BEGIN/COMMIT around delete + inserts) is a known follow-up.
 */
export async function savePortfolio(
  exec: QueryExecutor,
  userId: string,
  items: PortfolioItem[],
  name = 'default',
): Promise<{ portfolioId: string; count: number }> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  for (const item of items) {
    if (!item.producto?.trim()) throw new Error('producto es obligatorio');
  }

  const up = await exec(UPSERT_PORTFOLIO_SQL, [userId, name]);
  const portfolioId = up.rows[0].id as string;

  await exec('DELETE FROM portfolio_items WHERE portfolio_id = $1', [portfolioId]);

  for (const item of items) {
    await exec(INSERT_ITEM_SQL, [
      portfolioId,
      item.producto,
      item.ticker_isin ?? null,
      item.monto ?? null,
      item.moneda ?? null,
      item.custodio ?? null,
      item.metadata === undefined || item.metadata === null ? null : JSON.stringify(item.metadata),
    ]);
  }

  return { portfolioId, count: items.length };
}

/** Load the user's named portfolio; null when none was saved. */
export async function getPortfolio(
  exec: QueryExecutor,
  userId: string,
  name = 'default',
): Promise<{ portfolioId: string; items: PortfolioItem[] } | null> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const p = await exec('SELECT id FROM portfolios WHERE user_id = $1 AND name = $2', [userId, name]);
  if (p.rows.length === 0) return null;
  const portfolioId = p.rows[0].id as string;
  const { rows } = await exec(
    'SELECT producto, ticker_isin, monto, moneda, custodio, metadata FROM portfolio_items WHERE portfolio_id = $1 ORDER BY id',
    [portfolioId],
  );
  return { portfolioId, items: rows as PortfolioItem[] };
}
