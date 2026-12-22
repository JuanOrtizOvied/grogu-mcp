import XlsxPopulate from 'xlsx-populate';
import { actualAllocationByDRow, type DRowFraction } from '../domain/actualAllocation.js';
import type { Posicion } from '../domain/portfolio.js';
import { PLANTILLA_B64 } from './plantillaBase64.generated.js';

// Template is bundled as base64 (scripts/bundle-assets.mjs); atob works in Node 20 and Workers.
const templateBytes = (): Uint8Array => Uint8Array.from(atob(PLANTILLA_B64), (c) => c.charCodeAt(0));

// Geographic breakdown as SAME-SHEET formulas over the leaf % rows (the template
// cells are blank; the reference workbook computes these from its 7 source sheets,
// which a standalone single-sheet download does not have — that would be #REF).
// Convention (as in SABBI's earlier single-sheet template): cash (D89) -> Perú,
// mercados privados (D28..D38) -> Extranjero; every leaf row appears exactly once,
// so the two sum to 100%. D107/D108 scale by the portfolio share D9 (=1-D8); the
// empresas-direct term is dropped (it needs the source sheets and is 0 standalone).
const GEO_FORMULAS: ReadonlyArray<readonly [string, string]> = [
  ['D102', 'D17+D18+D19+D45+D48+D51+D63+D70+D89'],
  ['D103', 'D21+D28+D30+D32+D34+D36+D38+D46+D49+D52+D59+D60+D61+D62+D65+D66+D67+D68+D69+D77+D78+D79+D81+D82'],
  ['D107', 'D102*D9'],
  ['D108', 'D103*D9'],
];

/**
 * Fill a copy of the bundled template's Actual% column (D) from a PRECOMPUTED
 * allocation (one fraction per template row), preserving everything else. The
 * template's categories, subcategories and rows are never changed — only column D
 * values and the same-sheet geographic formulas are written. Returns the .xlsx bytes.
 */
export async function generarExcelDesdeAsignacion(rows: DRowFraction[]): Promise<Buffer> {
  const wb = await XlsxPopulate.fromDataAsync(templateBytes());
  const ws = wb.sheet('Sheet1');
  for (const { dRow, fraction } of rows) {
    ws.cell('D' + dRow).value(fraction);
  }
  for (const [addr, formula] of GEO_FORMULAS) {
    ws.cell(addr).formula(formula);
  }
  return (await wb.outputAsync()) as Buffer;
}

/** Fill the template's Actual% column (D) from positions (dominant-leaf, via `sub`). */
export async function generarExcel(posiciones: Posicion[], opts: { proporciones?: boolean } = {}): Promise<Buffer> {
  return generarExcelDesdeAsignacion(actualAllocationByDRow(posiciones, opts));
}

/** Same, base64-encoded (for returning through the MCP tool). */
export async function generarExcelBase64(
  posiciones: Posicion[],
  opts: { proporciones?: boolean } = {},
): Promise<string> {
  return (await generarExcel(posiciones, opts)).toString('base64');
}
