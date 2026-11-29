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

// word_similarity (ambas direcciones) matchea un nombre corto dentro de una query larga
// y viceversa: "fondo oportunidad" ~0.9 contra "Sabi fondo oportunidad clase A",
// donde similarity() plano daría ~0.45. Sigue siendo léxico: no cubre cross-idioma/acrónimos.
const SQL = `SELECT id, code, name, ticker_isin, manager, asset_class, geographic_focus, underlying,
       currency, investment_horizon,
       GREATEST(
         word_similarity(unaccent(lower(name)), unaccent(lower($1))),
         word_similarity(unaccent(lower($1)), unaccent(lower(name))),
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
  const limite = opts.limite ?? 10;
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
  let mensaje: string;
  if (encontrado) {
    mensaje = `Producto encontrado en el catálogo con alta confianza (similitud ${best!.score.toFixed(3)} ≥ ${umbral}). Usá su clasificación directamente.`;
  } else if (candidatos.length > 0) {
    // Trigram is only a lexical retriever: a low score does NOT mean "no match".
    // Claude is the semantic judge over these candidates.
    mensaje =
      `Ningún candidato alcanza el umbral de alta confianza (≥ ${umbral}) para "${consulta}". ` +
      `El score es solo una pista léxica por trigramas, NO semántica: un score bajo no significa que no sea el mismo producto. ` +
      `Evaluá los ${candidatos.length} candidatos y, si alguno es plausiblemente el mismo producto, usá su clasificación. ` +
      `Si ninguno encaja y el nombre viene en otro idioma o abreviado (ej. "EM" → "Mercados Emergentes", "Debt" → "Deuda"), ` +
      `reintentá buscar_producto con el nombre traducido/expandido ANTES de ir a la web. ` +
      `Solo si aun así ninguno encaja, buscá este producto en la web y clasificálo con la taxonomía.` +
      ` Al clasificar un producto encontrado en la web, asigná a cada posición una hoja válida de la taxonomía Sabbi como su "sub": llamá a consultar_taxonomia para obtener la lista de ids de hojas válidas.`;
  } else {
    mensaje = `Sin candidatos en el catálogo para "${consulta}". Buscá este producto en la web y clasificálo con la taxonomía.` +
      ` Al clasificar un producto encontrado en la web, asigná a cada posición una hoja válida de la taxonomía Sabbi como su "sub": llamá a consultar_taxonomia para obtener la lista de ids de hojas válidas.`;
  }

  return { encontrado, umbral, consulta, score, producto, candidatos, mensaje };
}
