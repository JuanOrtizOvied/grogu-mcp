// Canonical taxonomy matching the Sabbi Excel template.
// Each leaf is one subcategory, mapped to its "Actual %" cell row (column D of Sheet1).

export interface TaxonomyLeaf {
  /** Stable slug. */
  id: string;
  /** Level-1 category name. */
  categoria: string;
  /** Level-1 category number (1..6). */
  categoriaNum: number;
  /** Level-2 group. */
  rubro: string;
  /** Level-3 subcategory label (human-facing). */
  sub: string;
  /** Row of the Actual % cell in column D of Sheet1. */
  dRow: number;
}

export const TAXONOMY: readonly TaxonomyLeaf[] = Object.freeze([
  Object.freeze({ id: 're-peru-residencial', categoriaNum: 1, categoria: 'Inversiones Directas', rubro: 'Real Estate Perú', sub: 'Residencial', dRow: 17 }),
  Object.freeze({ id: 're-peru-oficinas', categoriaNum: 1, categoria: 'Inversiones Directas', rubro: 'Real Estate Perú', sub: 'Oficinas', dRow: 18 }),
  Object.freeze({ id: 're-peru-comercial-industrial', categoriaNum: 1, categoria: 'Inversiones Directas', rubro: 'Real Estate Perú', sub: 'Comercial / Industrial', dRow: 19 }),
  Object.freeze({ id: 're-extranjero', categoriaNum: 1, categoria: 'Inversiones Directas', rubro: 'Real Estate Extranjero', sub: 'Propiedades en el Extranjero en general', dRow: 21 }),
  Object.freeze({ id: 'mp-deuda-privada', categoriaNum: 2, categoria: 'Mercados Privados', rubro: 'Deuda Privada', sub: 'Private Debt', dRow: 28 }),
  Object.freeze({ id: 'mp-private-equity', categoriaNum: 2, categoria: 'Mercados Privados', rubro: 'Private Equity', sub: 'Private Equity', dRow: 30 }),
  Object.freeze({ id: 'mp-venture-capital', categoriaNum: 2, categoria: 'Mercados Privados', rubro: 'Venture Capital', sub: 'Venture Capital', dRow: 32 }),
  Object.freeze({ id: 'mp-real-estate', categoriaNum: 2, categoria: 'Mercados Privados', rubro: 'Real Estate', sub: 'Real Estate', dRow: 34 }),
  Object.freeze({ id: 'mp-hedge-funds', categoriaNum: 2, categoria: 'Mercados Privados', rubro: 'Hedge Funds', sub: 'Hedge Funds', dRow: 36 }),
  Object.freeze({ id: 'mp-infraestructura', categoriaNum: 2, categoria: 'Mercados Privados', rubro: 'Infraestructure', sub: 'Infrastructure', dRow: 38 }),
  Object.freeze({ id: 'cd-real-estate-peru', categoriaNum: 3, categoria: 'Club Deals', rubro: 'Real Estate', sub: 'Perú', dRow: 45 }),
  Object.freeze({ id: 'cd-real-estate-extranjero', categoriaNum: 3, categoria: 'Club Deals', rubro: 'Real Estate', sub: 'Extranjero', dRow: 46 }),
  Object.freeze({ id: 'cd-deuda-privada-peru', categoriaNum: 3, categoria: 'Club Deals', rubro: 'Deuda Privada', sub: 'Perú', dRow: 48 }),
  Object.freeze({ id: 'cd-deuda-privada-extranjero', categoriaNum: 3, categoria: 'Club Deals', rubro: 'Deuda Privada', sub: 'Extranjero', dRow: 49 }),
  Object.freeze({ id: 'cd-otros-peru', categoriaNum: 3, categoria: 'Club Deals', rubro: 'Otros', sub: 'Perú', dRow: 51 }),
  Object.freeze({ id: 'cd-otros-extranjero', categoriaNum: 3, categoria: 'Club Deals', rubro: 'Otros', sub: 'Extranjero', dRow: 52 }),
  Object.freeze({ id: 'pub-rv-us-large', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Variable Mercados Publicos', sub: 'US Large Cap', dRow: 59 }),
  Object.freeze({ id: 'pub-rv-us-mid-small', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Variable Mercados Publicos', sub: 'US Mid and Small Cap', dRow: 60 }),
  Object.freeze({ id: 'pub-rv-desarrollados-ex-us', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Variable Mercados Publicos', sub: 'Mercados Desarrollados (ex US)', dRow: 61 }),
  Object.freeze({ id: 'pub-rv-emergentes-ex-peru', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Variable Mercados Publicos', sub: 'Mercados Emergentes (ex Peru)', dRow: 62 }),
  Object.freeze({ id: 'pub-rv-peru', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Variable Mercados Publicos', sub: 'Perú', dRow: 63 }),
  Object.freeze({ id: 'pub-rf-us-treasuries', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Fija Mercados Públicos', sub: 'US Treasuries (Bonos del Tesoro de US)', dRow: 65 }),
  Object.freeze({ id: 'pub-rf-ig', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Fija Mercados Públicos', sub: 'Bonos Corporativos Investment Grade (AAA-BBB)', dRow: 66 }),
  Object.freeze({ id: 'pub-rf-high-yield', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Fija Mercados Públicos', sub: 'Bonos High Yield (BB o menor)', dRow: 67 }),
  Object.freeze({ id: 'pub-rf-emergentes', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Fija Mercados Públicos', sub: 'Bonos de Mercados Emergentes', dRow: 68 }),
  Object.freeze({ id: 'pub-rf-latam', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Fija Mercados Públicos', sub: 'Bonos Latinoamérica', dRow: 69 }),
  Object.freeze({ id: 'pub-rf-peru', categoriaNum: 4, categoria: 'Mercados Públicos', rubro: 'Renta Fija Mercados Públicos', sub: 'Bonos Perú', dRow: 70 }),
  Object.freeze({ id: 'otros-cripto-btc', categoriaNum: 5, categoria: 'Otros', rubro: 'Cripto', sub: 'Bitcoin', dRow: 77 }),
  Object.freeze({ id: 'otros-cripto-eth', categoriaNum: 5, categoria: 'Otros', rubro: 'Cripto', sub: 'Ethereum', dRow: 78 }),
  Object.freeze({ id: 'otros-cripto-otras', categoriaNum: 5, categoria: 'Otros', rubro: 'Cripto', sub: 'Otras Criptomonedas', dRow: 79 }),
  Object.freeze({ id: 'otros-commodities-oro', categoriaNum: 5, categoria: 'Otros', rubro: 'Commodities', sub: 'Oro', dRow: 81 }),
  Object.freeze({ id: 'otros-commodities-otros', categoriaNum: 5, categoria: 'Otros', rubro: 'Commodities', sub: 'Otros Commodities', dRow: 82 }),
  Object.freeze({ id: 'cash-depositos-mm', categoriaNum: 6, categoria: 'Cash y Equivalentes', rubro: 'Cash', sub: 'Depósitos a Plazo, Fondos de Money Market', dRow: 89 }),
]);

const BY_ID: ReadonlyMap<string, TaxonomyLeaf> = new Map(TAXONOMY.map((l) => [l.id, l]));

export function leafById(id: string): TaxonomyLeaf | undefined {
  return BY_ID.get(id);
}

export function isValidLeafId(id: string): boolean {
  return BY_ID.has(id);
}
