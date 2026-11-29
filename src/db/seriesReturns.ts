import type { QueryExecutor } from './pool.js';

export interface SeriesReturn {
  return_min: number;
  return_max: number;
  score: number;
}

const SQL = `
WITH best AS (
  SELECT p.code,
         GREATEST(
           word_similarity(unaccent(lower(p.name)), unaccent(lower($1))),
           word_similarity(unaccent(lower($1)), unaccent(lower(p.name)))
         )::float8 AS score
  FROM public.catalog_product p
  WHERE p.is_deleted = false
  ORDER BY score DESC
  LIMIT 1
)
SELECT min(s.return_min)::float8 AS return_min,
       max(s.return_max)::float8 AS return_max,
       best.score
FROM best
JOIN public.catalog_product_series s
  ON s.product_code = best.code AND s.is_deleted = false
GROUP BY best.score`;

/**
 * Looks up the overall annual-return range (fractions) across a product's
 * non-deleted series, matching the product by name. Returns null when there is
 * no confident match or no usable returns.
 */
export async function getSeriesReturnByName(
  exec: QueryExecutor,
  name: string,
  umbral = 0.5,
): Promise<SeriesReturn | null> {
  const q = name.trim();
  if (!q) return null;
  const { rows } = await exec(SQL, [q]);
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  const score = Number(row.score);
  const min = row.return_min == null ? NaN : Number(row.return_min);
  const max = row.return_max == null ? NaN : Number(row.return_max);
  if (!(score >= umbral) || Number.isNaN(min) || Number.isNaN(max)) return null;
  return { return_min: min, return_max: max, score };
}
