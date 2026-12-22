import type { QueryExecutor } from './pool.js';
import { withVersionRetry } from './versionRetry.js';

export interface PortfolioItem {
  /** DB row id; present when read via getPortfolio, absent when building items to save. */
  id?: string;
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

const NEXT_VERSION =
  'COALESCE((SELECT MAX(version) FROM portfolio_versions WHERE user_id = $1 AND name = $2), 0) + 1';

// Portfolios saved before versioning existed have no version yet: capture what is
// stored now, so replacing it does not lose it. No-op once any version exists.
// Oldest rows hold only an amount (`a`): it is turned into a weight, never copied.
const SNAPSHOT_BASELINE_SQL = `WITH base AS (
  SELECT *, CASE WHEN jsonb_typeof(metadata->'a') = 'number' AND (metadata->>'a')::numeric > 0
    THEN (metadata->>'a')::numeric END AS monto_a
  FROM portfolio_items WHERE portfolio_id = $3
), pesos AS (
  SELECT *, round(monto_a / NULLIF(sum(monto_a) OVER (), 0) * 100, 4) AS peso_a FROM base
)
INSERT INTO portfolio_versions (user_id, name, items, version)
SELECT $1::uuid, $2::text, jsonb_agg(jsonb_build_object(
    'producto', producto, 'ticker_isin', ticker_isin, 'moneda', moneda, 'custodio', custodio,
    'metadata', CASE WHEN metadata ? 'peso' OR peso_a IS NULL THEN metadata - 'a' - 'monto'
      ELSE (metadata - 'a' - 'monto') || jsonb_build_object('peso', peso_a) END) ORDER BY id), 1
FROM pesos
WHERE NOT EXISTS (SELECT 1 FROM portfolio_versions WHERE user_id = $1 AND name = $2)
HAVING count(*) > 0
ON CONFLICT DO NOTHING`;

// Rendering the same portfolio again saves it again: only a real change adds a version.
const INSERT_VERSION_SQL = `INSERT INTO portfolio_versions (user_id, name, items, version)
SELECT $1::uuid, $2::text, $3::jsonb, ${NEXT_VERSION}
WHERE $3::jsonb IS DISTINCT FROM (
  SELECT items FROM portfolio_versions WHERE user_id = $1 AND name = $2 ORDER BY version DESC LIMIT 1)`;

/** An item as kept in history: same data, without any absolute amount. */
function sinMontos(item: PortfolioItem): Record<string, unknown> {
  let metadata = item.metadata ?? null;
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const { a: _a, monto: _monto, ...resto } = metadata as Record<string, unknown>;
    metadata = resto;
  }
  return {
    producto: item.producto,
    ticker_isin: item.ticker_isin ?? null,
    moneda: item.moneda ?? null,
    custodio: item.custodio ?? null,
    metadata,
  };
}

/**
 * Replace the user's named portfolio with the given items, keeping every earlier
 * one in portfolio_versions. History is written BEFORE the delete, so a failure
 * halfway never loses a portfolio.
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

  await exec(SNAPSHOT_BASELINE_SQL, [userId, name, portfolioId]);
  const version = JSON.stringify(items.map(sinMontos));
  await withVersionRetry(() => exec(INSERT_VERSION_SQL, [userId, name, version]));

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
    'SELECT id, producto, ticker_isin, monto, moneda, custodio, metadata FROM portfolio_items WHERE portfolio_id = $1 ORDER BY id',
    [portfolioId],
  );
  return { portfolioId, items: rows as PortfolioItem[] };
}

/**
 * Additively update a single item's metadata in place (no delete/reinsert, so other items
 * and other metadata fields are untouched). Used to persist the template classification.
 */
export async function updateItemMetadata(
  exec: QueryExecutor,
  itemId: string,
  metadata: unknown,
): Promise<void> {
  await exec('UPDATE portfolio_items SET metadata = $1 WHERE id = $2', [
    metadata === undefined || metadata === null ? null : JSON.stringify(metadata),
    itemId,
  ]);
}
