import type { QueryExecutor } from './pool.js';

export interface CatalogProduct {
  id: number;
  code: string;
  name: string;
  ticker_isin: string | null;
  manager: string | null;
  asset_class: unknown;
  geographic_focus: unknown;
  underlying: unknown;
  currency: string | null;
  investment_horizon: string | null;
}

export interface CatalogCandidate extends CatalogProduct {
  score: number;
}

export interface CatalogSearchResult {
  encontrado: boolean;
  umbral: number;
  consulta: string;
  score: number | null;
  producto: CatalogProduct | null;
  candidatos: CatalogCandidate[];
  mensaje: string;
}

export interface BuscarOpts {
  consulta: string;
  ticker_isin?: string;
  umbral?: number;
  limite?: number;
}

const SQL = `SELECT id, code, name, ticker_isin, manager, asset_class, geographic_focus, underlying,
       currency, investment_horizon,
       GREATEST(
         similarity(unaccent(lower(name)), unaccent(lower($1))),
         CASE WHEN $2 <> '' AND ticker_isin IS NOT NULL AND lower(ticker_isin) = lower($2) THEN 1 ELSE 0 END
       )::float8 AS score
FROM public.catalog_product
WHERE is_deleted = false
ORDER BY score DESC
LIMIT $3`;

/** Look up a product by trigram similarity; confident match only at score >= umbral. */
export async function buscarProducto(exec: QueryExecutor, opts: BuscarOpts): Promise<CatalogSearchResult> {
  const consulta = opts.consulta.trim();
  if (!consulta) throw new Error('consulta es obligatoria');
  const umbral = opts.umbral ?? 0.95;
  const limite = opts.limite ?? 5;
  if (!(umbral >= 0 && umbral <= 1)) throw new Error('umbral debe estar entre 0 y 1');
  if (!(limite >= 1)) throw new Error('limite debe ser >= 1');

  const { rows } = await exec(SQL, [consulta, opts.ticker_isin ?? '', limite]);
  const candidatos: CatalogCandidate[] = rows.map((r) => ({ ...r, score: Number(r.score) }));
  const best = candidatos[0] ?? null;
  const encontrado = best !== null && best.score >= umbral;

  let producto: CatalogProduct | null = null;
  if (encontrado && best) {
    const { score: _score, ...rest } = best;
    producto = rest;
  }

  const score = best ? best.score : null;
  const mensaje = encontrado
    ? `Producto encontrado en el catálogo con similitud ${best!.score.toFixed(3)}.`
    : `Sin coincidencia ≥ ${umbral} en el catálogo para "${consulta}". Buscá este producto en la web y clasificálo con la taxonomía.`;

  return { encontrado, umbral, consulta, score, producto, candidatos, mensaje };
}
