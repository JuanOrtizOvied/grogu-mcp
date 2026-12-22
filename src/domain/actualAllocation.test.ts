import { describe, it, expect } from 'vitest';
import { actualAllocationByDRow } from './actualAllocation.js';
import type { Posicion } from './portfolio.js';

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

describe('actualAllocationByDRow', () => {
  it('returns fraction 1.0 for a single position', () => {
    expect(actualAllocationByDRow([pos()])).toEqual([{ dRow: 59, fraction: 1 }]);
  });

  it('sums positions that map to the same leaf', () => {
    const r = actualAllocationByDRow([pos({ a: 30 }), pos({ a: 70 })]);
    expect(r).toEqual([{ dRow: 59, fraction: 1 }]);
  });

  it('spreads fractions across leaves, ascending by dRow, summing to 1', () => {
    const r = actualAllocationByDRow([
      pos({ a: 25, sub: 'cash-depositos-mm' }),
      pos({ a: 50, sub: 'pub-rv-us-large' }),
      pos({ a: 25, sub: 're-peru-residencial' }),
    ]);
    expect(r.map((x) => x.dRow)).toEqual([17, 59, 89]);
    expect(r.map((x) => x.fraction)).toEqual([0.25, 0.5, 0.25]);
    expect(r.reduce((s, x) => s + x.fraction, 0)).toBeCloseTo(1, 12);
  });

  it('keeps a partial portfolio given in weights as it is: 60/30 is not scaled to 67/33', () => {
    const partial = [pos({ a: 60 }), pos({ a: 30, sub: 'cash-depositos-mm' })];
    expect(actualAllocationByDRow(partial, { proporciones: true }).map((x) => x.fraction)).toEqual([0.6, 0.3]);
    expect(actualAllocationByDRow([pos({ a: 60.3 }), pos({ a: 40.1 })], { proporciones: true })[0].fraction).toBe(1);
  });

  it('throws when a position has no sub, naming the index', () => {
    expect(() => actualAllocationByDRow([pos(), pos({ sub: undefined })])).toThrow(/posiciones\[1\]/);
  });

  it('throws when a position has an invalid sub', () => {
    expect(() => actualAllocationByDRow([pos({ sub: 'bogus' })])).toThrow(/posiciones\[0\]/);
  });

  it('throws on empty input', () => {
    expect(() => actualAllocationByDRow([])).toThrow();
  });
});
