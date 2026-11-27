import { describe, it, expect } from 'vitest';
import XlsxPopulate from 'xlsx-populate';
import { generarExcel, generarExcelBase64 } from './generate.js';
import type { Posicion } from '../domain/portfolio.js';

function pos(overrides: Partial<Posicion> = {}): Posicion {
  return {
    n: 'Position',
    c: 'Renta variable',
    a: 100,
    g: 'EEUU',
    liq: 'Alta',
    sub: 'pub-rv-us-large',
    ...overrides,
  };
}

const sample: Posicion[] = [
  pos({ n: 'A', a: 100, g: 'Perú', sub: 're-peru-residencial' }),
  pos({ n: 'B', a: 300, sub: 'pub-rv-us-large' }),
];

describe('generarExcel', () => {
  it('fills Actual% cells with fractions', async () => {
    const wb = await XlsxPopulate.fromDataAsync(await generarExcel(sample));
    const ws = wb.sheet('Sheet1');
    expect(ws.cell('D17').value()).toBeCloseTo(0.25, 10);
    expect(ws.cell('D59').value()).toBeCloseTo(0.75, 10);
  });

  it('preserves template formulas', async () => {
    const wb = await XlsxPopulate.fromDataAsync(await generarExcel(sample));
    const formula = wb.sheet('Sheet1').cell('D20').formula();
    expect(formula?.replace(/^=/, '')).toBe('SUM(D17:D19)');
  });

  it('leaves cells without positions untouched', async () => {
    const wb = await XlsxPopulate.fromDataAsync(await generarExcel(sample));
    const v = wb.sheet('Sheet1').cell('D30').value();
    expect(v === undefined || v === null).toBe(true);
  });

  it('base64 variant decodes to a valid workbook', async () => {
    const b64 = await generarExcelBase64(sample);
    const wb = await XlsxPopulate.fromDataAsync(Buffer.from(b64, 'base64'));
    expect(wb.sheet('Sheet1').cell('D17').value()).toBeCloseTo(0.25, 10);
  });
});
