import { describe, it, expect } from 'vitest';
import { redactarDescripcion, redactarMontos } from './montos.js';

describe('redactarMontos', () => {
  it.each([
    ['perdí 200 mil dólares en 2020', 'perdí [monto] en 2020'],
    ['tengo 2 millones', 'tengo [monto]'],
    ['tengo US$ 1,500,000.50 invertidos', 'tengo [monto] invertidos'],
    ['puse $500 y S/ 50 mil', 'puse [monto] y [monto]'],
    ['puse S/. 300', 'puse [monto]'],
    ['un ticket de 50k', 'un ticket de [monto]'],
    ['cerca de USD 2M', 'cerca de [monto]'],
    ['cerca de 2.5 MM', 'cerca de [monto]'],
    ['heredé dos millones de dólares', 'heredé [monto]'],
    ['ahorré medio millón', 'ahorré [monto]'],
    ['ahorré millón y medio de soles', 'ahorré [monto]'],
    ['ahorré un millón y medio de soles', 'ahorré [monto]'],
    ['gané doscientos cincuenta mil soles', 'gané [monto]'],
    ['entre 100 y 200 mil dólares', 'entre [monto]'],
    ['vendí por 350000', 'vendí por [monto]'],
    ['vendí por 1.200.000', 'vendí por [monto]'],
    ['pagué 300 euros', 'pagué [monto]'],
    ['un par de millones', '[monto]'],
    ['perdí mil dólares', 'perdí [monto]'],
  ])('redacts "%s"', (input, expected) => {
    expect(redactarMontos(input)).toBe(expected);
  });

  it.each([
    'tengo 60% en inmuebles desde 2008',
    'invierto hace 15 años y viví 2008, 2020 y 2022',
    'sigo el S&P 500',
    'aporto a mi 401k',
    'un tope de 8% por posición',
    'liquidez para 6 meses',
    'prefiero dólares a soles',
    'mil gracias, lo pensé mil veces',
    'tengo 3 mercados y 12 posiciones',
    'compré uno y vendí dos',
  ])('keeps "%s"', (input) => {
    expect(redactarMontos(input)).toBe(input);
  });

  it('stays fast on a very long run of number words', () => {
    const t0 = performance.now();
    redactarMontos('dos '.repeat(20_000));
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it('is idempotent', () => {
    const once = redactarMontos('perdí 200 mil dólares');
    expect(redactarMontos(once)).toBe(once);
  });
});

describe('redactarDescripcion', () => {
  it('redacts only the free-text description, never product data', () => {
    const p = { n: 'Fondo 50000', cod: 'BD-00006', min: 100000, d: 'Fondo de deuda. Monto invertido USD 125,000.40' };
    expect(redactarDescripcion(p)).toEqual({ ...p, d: 'Fondo de deuda. Monto invertido [monto]' });
    expect(p.d).toContain('125,000.40');
  });

  it('passes through anything without a text description', () => {
    expect(redactarDescripcion({ n: 'A' })).toEqual({ n: 'A' });
    expect(redactarDescripcion(null)).toBeNull();
    expect(redactarDescripcion('x')).toBe('x');
  });
});
