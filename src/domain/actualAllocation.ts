import type { Posicion } from './portfolio.js';
import { leafById } from './taxonomy.js';

export interface DRowFraction {
  dRow: number;
  fraction: number;
}

/**
 * What 100% means. Amounts: their sum. Weights (%): the whole portfolio, so a partial
 * one (60 + 30) keeps its figures instead of being scaled up.
 */
export function baseDeAsignacion(total: number, proporciones = false): number {
  return proporciones ? Math.max(total, 100) : total;
}

/**
 * Aggregate positions into Actual% fractions per template row.
 * - Every position MUST have a valid `sub`; throws otherwise (classification is required for Excel).
 * - fraction = sum(amount for that leaf) / base (see baseDeAsignacion). Stored as a FRACTION (0.10 = 10%),
 *   because the template cell format is 0.000%.
 * - Returns one entry per leaf that has any amount (dRow ascending). Leaves with no positions are omitted.
 */
export function actualAllocationByDRow(posiciones: Posicion[], opts: { proporciones?: boolean } = {}): DRowFraction[] {
  if (!Array.isArray(posiciones) || posiciones.length === 0) {
    throw new Error('Se necesita al menos una posición para calcular la asignación actual');
  }
  const byRow = new Map<number, number>();
  let total = 0;
  posiciones.forEach((p, i) => {
    const leaf = typeof p.sub === 'string' ? leafById(p.sub) : undefined;
    if (!leaf) {
      throw new Error(`posiciones[${i}].sub: subcategoría faltante o desconocida "${String(p.sub)}"`);
    }
    byRow.set(leaf.dRow, (byRow.get(leaf.dRow) ?? 0) + p.a);
    total += p.a;
  });
  const base = baseDeAsignacion(total, opts.proporciones);
  return [...byRow.entries()]
    .sort(([a], [b]) => a - b)
    .map(([dRow, amount]) => ({ dRow, fraction: amount / base }));
}
