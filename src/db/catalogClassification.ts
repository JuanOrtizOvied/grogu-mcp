import type { QueryExecutor } from './pool.js';

/**
 * Fetch a product's raw asset_class + underlying breakdowns from boba, to show
 * them per position in the panel. Matches by `code` first (exact), then by name
 * (word_similarity, same lexical retriever used elsewhere). Returns null when
 * nothing matches confidently, so the caller falls back to the single class/theme.
 */
export interface CatalogClassification {
  asset_class: unknown;
  underlying: unknown;
}

const BY_CODE_SQL =
  'SELECT asset_class, underlying FROM public.catalog_product WHERE code = $1 AND is_deleted = false LIMIT 1';

const BY_NAME_SQL = `WITH best AS (
  SELECT asset_class, underlying,
         GREATEST(
           word_similarity(unaccent(lower(name)), unaccent(lower($1))),
           word_similarity(unaccent(lower($1)), unaccent(lower(name)))
         )::float8 AS score
  FROM public.catalog_product
  WHERE is_deleted = false
  ORDER BY score DESC
  LIMIT 1
)
SELECT asset_class, underlying, score FROM best`;

export async function getCatalogClassification(
  exec: QueryExecutor,
  q: { code?: string | null; name?: string | null },
  umbral = 0.5,
): Promise<CatalogClassification | null> {
  const code = q.code?.trim();
  if (code) {
    const { rows } = await exec(BY_CODE_SQL, [code]);
    if (rows[0]) return { asset_class: rows[0].asset_class, underlying: rows[0].underlying };
    // code not found → fall through to the name match
  }

  const name = q.name?.trim();
  if (!name) return null;
  const { rows } = await exec(BY_NAME_SQL, [name]);
  const r = rows[0];
  if (!r || !(Number(r.score) >= umbral)) return null;
  return { asset_class: r.asset_class, underlying: r.underlying };
}
