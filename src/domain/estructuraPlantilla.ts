import { TAXONOMY } from './taxonomy.js';
import { asignacionDesdeClasificacion, storedClassification, type PositionClassification } from './lookThrough.js';
import type { Posicion } from './portfolio.js';

// ---------------------------------------------------------------------------
// The saved portfolio laid out like the downloadable Excel template: its six
// sections (categorías) and, inside each, every template line (subcategorías),
// with the labels written in plantilla.xlsx and the weight that would fill the
// line's Actual% cell. Weights come from the same allocation as the Excel
// download, over the classification PERSISTED on each position (never recomputed).
// ---------------------------------------------------------------------------

/** Section headers as written in the template (Sheet1: number in column B, label in column C). */
export const CATEGORIAS_PLANTILLA: ReadonlyArray<{ categoriaNum: number; numero: string; nombre: string }> =
  Object.freeze([
    { categoriaNum: 1, numero: '01', nombre: 'Inversiones directas' },
    { categoriaNum: 2, numero: '02', nombre: 'Mercados privados' },
    { categoriaNum: 3, numero: '03', nombre: 'Club deals' },
    { categoriaNum: 4, numero: '04', nombre: 'Acciones y bonos en bolsa' },
    { categoriaNum: 5, numero: '05', nombre: 'Cripto y commodities' },
    { categoriaNum: 6, numero: '06', nombre: 'Ahorros y efectivo' },
  ]);

/** Group labels (template column B) that the taxonomy spells differently. */
const GRUPO_PLANTILLA: Readonly<Record<string, string>> = Object.freeze({ Infraestructure: 'Infraestructura' });

export interface SubcategoriaPlantilla {
  /** Stable taxonomy leaf id. */
  id: string;
  /** Line label (template column C). */
  nombre: string;
  /** Group the line belongs to (template column B), e.g. "Real Estate". */
  grupo: string;
  peso_pct: number;
}

export interface CategoriaPlantilla {
  numero: string;
  nombre: string;
  peso_pct: number;
  subcategorias: SubcategoriaPlantilla[];
}

export interface EstructuraPortafolio {
  categorias: CategoriaPlantilla[];
  /** Weight with no stored classification, or the unmapped share of a position. */
  sin_clasificar_pct: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Lay the positions out in the template's sections and lines, with every line present (0 when empty). */
export function estructuraPortafolio(posiciones: Posicion[]): EstructuraPortafolio {
  const clasificaciones: PositionClassification[] = posiciones.map(
    (p) =>
      storedClassification(p) ?? {
        nombre: p.n,
        peso: typeof p.a === 'number' && Number.isFinite(p.a) && p.a > 0 ? p.a : 0,
        leaves: [],
        unresolved: [p.n],
      },
  );
  // Stored positions carry weights (%), so a partial portfolio keeps its own figures.
  const { rows } = asignacionDesdeClasificacion(clasificaciones, { proporciones: true });
  const pctPorFila = new Map(rows.map((r) => [r.dRow, r.fraction * 100]));

  const total = clasificaciones.reduce((s, c) => s + (c.peso > 0 ? c.peso : 0), 0);
  const base = Math.max(total, 100);
  const asignado = rows.reduce((s, r) => s + r.fraction * 100, 0);

  const categorias = CATEGORIAS_PLANTILLA.map((cat) => {
    const hojas = TAXONOMY.filter((l) => l.categoriaNum === cat.categoriaNum);
    const suma = hojas.reduce((s, l) => s + (pctPorFila.get(l.dRow) ?? 0), 0);
    return {
      numero: cat.numero,
      nombre: cat.nombre,
      peso_pct: round2(suma),
      subcategorias: hojas.map((l) => ({
        id: l.id,
        nombre: l.sub,
        grupo: GRUPO_PLANTILLA[l.rubro] ?? l.rubro,
        peso_pct: round2(pctPorFila.get(l.dRow) ?? 0),
      })),
    };
  });

  return { categorias, sin_clasificar_pct: round2(Math.max(0, (total / base) * 100 - asignado)) };
}
