import { describe, it, expect } from 'vitest';
import XlsxPopulate from 'xlsx-populate';
import {
  generarExcel,
  generarExcelBase64,
  generarExcelDesdeAsignacion,
} from './generate.js';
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

  it('adds same-sheet geographic formulas (Perú / Extranjero / incluye empresas)', async () => {
    const wb = await XlsxPopulate.fromDataAsync(await generarExcel(sample));
    const ws = wb.sheet('Sheet1');
    const f = (addr: string) => ws.cell(addr).formula()?.replace(/^=/, '');
    expect(f('D102')).toBe('D17+D18+D19+D45+D48+D51+D63+D70+D89');
    expect(f('D103')).toBe(
      'D21+D28+D30+D32+D34+D36+D38+D46+D49+D52+D59+D60+D61+D62+D65+D66+D67+D68+D69+D77+D78+D79+D81+D82',
    );
    expect(f('D107')).toBe('D102*D9');
    expect(f('D108')).toBe('D103*D9');
  });

  it('base64 variant decodes to a valid workbook', async () => {
    const b64 = await generarExcelBase64(sample);
    const wb = await XlsxPopulate.fromDataAsync(Buffer.from(b64, 'base64'));
    expect(wb.sheet('Sheet1').cell('D17').value()).toBeCloseTo(0.25, 10);
  });
});

describe('generarExcelDesdeAsignacion', () => {
  it('fills Actual% cells from precomputed dRow fractions', async () => {
    const wb = await XlsxPopulate.fromDataAsync(
      await generarExcelDesdeAsignacion([
        { dRow: 17, fraction: 0.25 },
        { dRow: 59, fraction: 0.75 },
      ]),
    );
    const ws = wb.sheet('Sheet1');
    expect(ws.cell('D17').value()).toBeCloseTo(0.25, 10);
    expect(ws.cell('D59').value()).toBeCloseTo(0.75, 10);
  });

  it('adds the same geographic formulas and preserves the template', async () => {
    const wb = await XlsxPopulate.fromDataAsync(
      await generarExcelDesdeAsignacion([{ dRow: 89, fraction: 1 }]),
    );
    const ws = wb.sheet('Sheet1');
    const f = (addr: string) => ws.cell(addr).formula()?.replace(/^=/, '');
    expect(f('D102')).toBe('D17+D18+D19+D45+D48+D51+D63+D70+D89');
    expect(f('D20')).toBe('SUM(D17:D19)');
  });

  it('accepts an empty allocation (template unchanged, geo formulas still set)', async () => {
    const wb = await XlsxPopulate.fromDataAsync(await generarExcelDesdeAsignacion([]));
    const ws = wb.sheet('Sheet1');
    const d17 = ws.cell('D17').value();
    expect(d17 === undefined || d17 === null).toBe(true);
    expect(ws.cell('D107').formula()?.replace(/^=/, '')).toBe('D102*D9');
  });
});
