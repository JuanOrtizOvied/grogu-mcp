import XlsxPopulate from 'xlsx-populate';
import { actualAllocationByDRow } from '../domain/actualAllocation.js';
import type { Posicion } from '../domain/portfolio.js';
import { PLANTILLA_B64 } from './plantillaBase64.generated.js';

// Template is bundled as base64 (scripts/bundle-assets.mjs); atob works in Node 20 and Workers.
const templateBytes = (): Uint8Array => Uint8Array.from(atob(PLANTILLA_B64), (c) => c.charCodeAt(0));

/** Fill a copy of the bundled template's Actual% column (D) from positions, preserving everything else. Returns the .xlsx bytes. */
export async function generarExcel(posiciones: Posicion[]): Promise<Buffer> {
  const wb = await XlsxPopulate.fromDataAsync(templateBytes());
  const ws = wb.sheet('Sheet1');
  for (const { dRow, fraction } of actualAllocationByDRow(posiciones)) {
    ws.cell('D' + dRow).value(fraction);
  }
  return (await wb.outputAsync()) as Buffer;
}

/** Same, base64-encoded (for returning through the MCP tool). */
export async function generarExcelBase64(posiciones: Posicion[]): Promise<string> {
  return (await generarExcel(posiciones)).toString('base64');
}
