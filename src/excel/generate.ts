import { fileURLToPath } from 'node:url';
import XlsxPopulate from 'xlsx-populate';
import { actualAllocationByDRow } from '../domain/actualAllocation.js';
import type { Posicion } from '../domain/portfolio.js';

// The build copies plantilla.xlsx next to the compiled js, so this works from src and dist.
const templatePath = fileURLToPath(new URL('./plantilla.xlsx', import.meta.url));

/** Fill a copy of the bundled template's Actual% column (D) from positions, preserving everything else. Returns the .xlsx bytes. */
export async function generarExcel(posiciones: Posicion[]): Promise<Buffer> {
  const wb = await XlsxPopulate.fromFileAsync(templatePath);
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
