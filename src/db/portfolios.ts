import type { QueryExecutor } from './pool.js';
import { withVersionRetry } from './versionRetry.js';
import { redactarEtiqueta, redactarPosicion } from '../domain/montos.js';
import { relativeWeight } from '../domain/portfolio.js';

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

const UPSERT_PORTFOLIO_SQL = `INSERT INTO portfolios (user_id, name, completo) VALUES ($1, $2, $3)
ON CONFLICT (user_id, name) DO UPDATE
  SET completo = COALESCE(EXCLUDED.completo, portfolios.completo), updated_at = now()
RETURNING id, completo`;

const INSERT_ITEM_SQL = `INSERT INTO portfolio_items (portfolio_id, producto, ticker_isin, monto, moneda, custodio, metadata)
VALUES ($1, $2, $3, $4, $5, $6, $7)`;

// Counts archived portfolios too: after a reset the numbers keep growing, so a manifesto
// written with version 5 still notices that version 6 is newer.
const NEXT_VERSION = 'COALESCE((SELECT MAX(version) FROM portfolio_versions WHERE user_id = $1), 0) + 1';

// Portfolios saved before versioning existed have no version yet: capture what is
// stored now, so replacing it does not lose it. No rows once any version exists.
const SELECT_UNVERSIONED_SQL = `SELECT producto, ticker_isin, monto, moneda, custodio, metadata
FROM portfolio_items
WHERE portfolio_id = $3
  AND NOT EXISTS (SELECT 1 FROM portfolio_versions WHERE user_id = $1::uuid AND name = $2::text)
ORDER BY id`;

const INSERT_BASELINE_SQL = `INSERT INTO portfolio_versions (user_id, name, items, version)
VALUES ($1, $2, $3::jsonb, 1)
ON CONFLICT DO NOTHING`;

// Rendering the same portfolio again saves it again: only a real change adds a version.
const INSERT_VERSION_SQL = `INSERT INTO portfolio_versions (user_id, name, items, completo, version)
SELECT $1::uuid, $2::text, $3::jsonb, $4::boolean, ${NEXT_VERSION}
WHERE jsonb_build_object('items', $3::jsonb, 'completo', $4::boolean) IS DISTINCT FROM (
  SELECT jsonb_build_object('items', items, 'completo', completo)
  FROM portfolio_versions WHERE user_id = $1 AND name = $2 ORDER BY version DESC LIMIT 1)`;

const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The confidential amount of a legacy item: metadata.a, else the monto column. 0 when absent. */
export function montoLegado(item: { monto?: unknown; metadata?: unknown }): number {
  const a = esObjeto(item.metadata) ? item.metadata.a : undefined;
  const raw = typeof a === 'number' ? a : Number(item.monto);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/** An item as kept in history: same data, without any absolute amount. */
function sinMontos(item: PortfolioItem): Record<string, unknown> {
  let metadata = item.metadata ?? null;
  if (esObjeto(metadata)) {
    const { a: _a, monto: _monto, ...resto } = metadata;
    metadata = redactarPosicion(resto);
  }
  return {
    producto: redactarEtiqueta(item.producto),
    ticker_isin: item.ticker_isin ?? null,
    moneda: item.moneda ?? null,
    custodio: item.custodio ? redactarEtiqueta(item.custodio) : null,
    metadata,
  };
}

/** Items stored before versioning. The oldest hold only an amount: it becomes a weight, never copied. */
function versionInicial(items: PortfolioItem[]): Array<Record<string, unknown>> {
  const total = items.reduce((s, it) => s + montoLegado(it), 0);
  return items.map((it) => {
    const monto = montoLegado(it);
    const conPeso =
      esObjeto(it.metadata) && it.metadata.peso === undefined && monto > 0
        ? { ...it, metadata: { ...it.metadata, peso: relativeWeight(monto, total) } }
        : it;
    return sinMontos(conPeso);
  });
}

/**
 * Replace the user's named portfolio with the given items, keeping every earlier
 * one in portfolio_versions. History is written BEFORE the delete, so a failure
 * halfway never loses a portfolio. `completo` = whether the person said it is
 * their whole portfolio (null = not said now: an earlier answer is kept).
 * NOTE: this issues several statements and is NOT wrapped in a transaction yet;
 * atomicity (BEGIN/COMMIT around delete + inserts) is a known follow-up.
 */
export async function savePortfolio(
  exec: QueryExecutor,
  userId: string,
  items: PortfolioItem[],
  completo: boolean | null = null,
  name = 'default',
): Promise<{ portfolioId: string; count: number }> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  for (const item of items) {
    if (!item.producto?.trim()) throw new Error('producto es obligatorio');
  }

  const up = await exec(UPSERT_PORTFOLIO_SQL, [userId, name, completo]);
  const portfolioId = up.rows[0].id as string;

  const previos = await exec(SELECT_UNVERSIONED_SQL, [userId, name, portfolioId]);
  if (previos.rows.length > 0) {
    await exec(INSERT_BASELINE_SQL, [userId, name, JSON.stringify(versionInicial(previos.rows as PortfolioItem[]))]);
  }
  const version = JSON.stringify(items.map(sinMontos));
  await withVersionRetry(() => exec(INSERT_VERSION_SQL, [userId, name, version, up.rows[0].completo ?? null]));

  await exec('DELETE FROM portfolio_items WHERE portfolio_id = $1', [portfolioId]);

  for (const item of items) {
    await exec(INSERT_ITEM_SQL, [
      portfolioId,
      redactarEtiqueta(item.producto),
      item.ticker_isin ?? null,
      item.monto ?? null,
      item.moneda ?? null,
      item.custodio ? redactarEtiqueta(item.custodio) : null,
      item.metadata === undefined || item.metadata === null ? null : JSON.stringify(redactarPosicion(item.metadata)),
    ]);
  }

  return { portfolioId, count: items.length };
}

/** Load the user's named portfolio; null when none was saved. */
export async function getPortfolio(
  exec: QueryExecutor,
  userId: string,
  name = 'default',
): Promise<{ portfolioId: string; items: PortfolioItem[]; completo: boolean | null; version: number | null } | null> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const p = await exec(
    `SELECT id, completo,
       (SELECT MAX(version) FROM portfolio_versions WHERE user_id = $1 AND name = $2) AS version
     FROM portfolios WHERE user_id = $1 AND name = $2`,
    [userId, name],
  );
  if (p.rows.length === 0) return null;
  const portfolioId = p.rows[0].id as string;
  const { rows } = await exec(
    'SELECT id, producto, ticker_isin, monto, moneda, custodio, metadata FROM portfolio_items WHERE portfolio_id = $1 ORDER BY id',
    [portfolioId],
  );
  return { portfolioId, items: rows as PortfolioItem[], completo: p.rows[0].completo ?? null, version: p.rows[0].version ?? null };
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
