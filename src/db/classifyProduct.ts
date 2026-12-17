import type { QueryExecutor } from './pool.js';
import { isValidLeafId } from '../domain/taxonomy.js';

/** Catalog underlying slug -> Sabbi taxonomy leaf id. `reits-publicos` is intentionally absent. */
export const CROSSWALK: Record<string, string> = {
  'acciones-peru': 'pub-rv-peru',
  'bonos-corporativos-investment-grade-aaa-bbb': 'pub-rf-ig',
  'bonos-high-yield': 'pub-rf-high-yield',
  'bonos-latinoamerica': 'pub-rf-latam',
  'bonos-mercados-emergentes-global': 'pub-rf-emergentes',
  'bonos-peru': 'pub-rf-peru',
  cash: 'cash-depositos-mm',
  'club-deals-deuda-privada-peru': 'cd-deuda-privada-peru',
  'club-deals-deuda-privada-usa-y-otros': 'cd-deuda-privada-extranjero',
  'club-deals-otros-peru': 'cd-otros-peru',
  'club-deals-otros-usa': 'cd-otros-extranjero',
  'club-deals-real-estate-peru': 'cd-real-estate-peru',
  'club-deals-real-estate-usa-y-otros': 'cd-real-estate-extranjero',
  commodities: 'otros-commodities-otros',
  cripto: 'otros-cripto-otras',
  'desarrollados-ex-us': 'pub-rv-desarrollados-ex-us',
  'hedge-funds': 'mp-hedge-funds',
  'infrastructure-privada': 'mp-infraestructura',
  'mercados-emergentes-ex-peru': 'pub-rv-emergentes-ex-peru',
  oro: 'otros-commodities-oro',
  'private-credit-senior': 'mp-deuda-privada',
  'private-equity': 'mp-private-equity',
  'real-estate-privado-fondos': 'mp-real-estate',
  'us-large-cap': 'pub-rv-us-large',
  'us-mid-small-cap': 'pub-rv-us-mid-small',
  'us-treasuries-corto-plazo': 'pub-rf-us-treasuries',
  'us-treasuries-largo-plazo': 'pub-rf-us-treasuries',
  'venture-capital': 'mp-venture-capital',
};

const SQL = `
WITH best AS (
  SELECT p.underlying,
         GREATEST(
           word_similarity(unaccent(lower(p.name)), unaccent(lower($1))),
           word_similarity(unaccent(lower($1)), unaccent(lower(p.name)))
         )::float8 AS score
  FROM public.catalog_product p
  WHERE p.is_deleted = false
  ORDER BY score DESC
  LIMIT 1
)
SELECT underlying, score FROM best`;

interface Underlying {
  slugs?: string[];
  percentage?: number;
}

/**
 * Resolves a product's Sabbi taxonomy leaf from the catalog `underlying`,
 * matching the product by name. For blends, the dominant sleeve wins.
 * Returns null when there is no confident match or no mapped leaf.
 */
export async function getLeafByName(
  exec: QueryExecutor,
  name: string,
  umbral = 0.5,
): Promise<string | null> {
  const q = name.trim();
  if (!q) return null;
  const { rows } = await exec(SQL, [q]);
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  if (!(Number(row.score) >= umbral)) return null;

  let u: unknown = row.underlying;
  if (typeof u === 'string') {
    try {
      u = JSON.parse(u);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(u) || u.length === 0) return null;

  let top: Underlying | undefined;
  let topPct = -Infinity;
  for (const el of u as Underlying[]) {
    const pct = Number(el?.percentage);
    const val = Number.isFinite(pct) ? pct : 0;
    if (val > topPct) {
      top = el;
      topPct = val;
    }
  }
  const slug = top?.slugs?.[0];
  if (!slug) return null;
  const leaf = CROSSWALK[slug];
  return leaf && isValidLeafId(leaf) ? leaf : null;
}
