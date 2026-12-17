import { describe, it, expect, vi } from 'vitest';
import {
  lookThroughAllocation,
  classifyPositionsToTemplate,
  type LeafClassifier,
} from './lookThrough.js';
import type { Posicion } from './portfolio.js';

// Minimal crosswalk for tests: underlying slug -> taxonomy leaf id.
//   mp-deuda-privada = dRow 28, cd-real-estate-peru = 45,
//   pub-rv-us-large = 59, cash-depositos-mm = 89.
const CW: Record<string, string> = {
  'private-credit-senior': 'mp-deuda-privada',
  'club-deals-real-estate-peru': 'cd-real-estate-peru',
  'us-large-cap': 'pub-rv-us-large',
  cash: 'cash-depositos-mm',
};

function pos(overrides: Partial<Posicion> = {}): Posicion {
  return { n: 'Position', c: 'Clase', a: 100, g: 'EEUU', liq: 'Alta', ...overrides };
}

const neverClassify: LeafClassifier = async () => null;

describe('lookThroughAllocation', () => {
  it('splits a position across leaves by its underlying percentages', async () => {
    const classify = vi.fn<LeafClassifier>(async () => null);
    const { rows, unresolved } = await lookThroughAllocation(
      [
        pos({
          a: 100,
          underlying: [
            { slugs: ['private-credit-senior'], percentage: 80 },
            { slugs: ['club-deals-real-estate-peru'], percentage: 20 },
          ],
        }),
      ],
      classify,
      CW,
    );
    expect(rows).toEqual([
      { dRow: 28, fraction: 0.8 },
      { dRow: 45, fraction: 0.2 },
    ]);
    expect(unresolved).toEqual([]);
    expect(classify).not.toHaveBeenCalled(); // all slugs mapped deterministically
  });

  it('normalizes percentages that do not sum to 100', async () => {
    const { rows } = await lookThroughAllocation(
      [
        pos({
          a: 100,
          underlying: [
            { slugs: ['private-credit-senior'], percentage: 30 },
            { slugs: ['us-large-cap'], percentage: 10 },
          ],
        }),
      ],
      neverClassify,
      CW,
    );
    // 30/40 and 10/40 of the whole position.
    expect(rows).toEqual([
      { dRow: 28, fraction: 0.75 },
      { dRow: 59, fraction: 0.25 },
    ]);
  });

  it('aggregates shares landing on the same leaf across positions, ascending by dRow', async () => {
    const { rows } = await lookThroughAllocation(
      [
        pos({ a: 50, underlying: [{ slugs: ['us-large-cap'], percentage: 100 }] }),
        pos({
          a: 50,
          underlying: [
            { slugs: ['us-large-cap'], percentage: 40 },
            { slugs: ['cash'], percentage: 60 },
          ],
        }),
      ],
      neverClassify,
      CW,
    );
    // us-large: 0.5 + 0.5*0.4 = 0.7 ; cash: 0.5*0.6 = 0.3
    expect(rows).toEqual([
      { dRow: 59, fraction: 0.7 },
      { dRow: 89, fraction: 0.3 },
    ]);
    expect(rows.reduce((s, r) => s + r.fraction, 0)).toBeCloseTo(1, 12);
  });

  it('calls the classifier only for slugs the crosswalk cannot map', async () => {
    const classify = vi.fn<LeafClassifier>(async ({ slug }) =>
      slug === 'unmapped-slug' ? 'pub-rv-us-large' : null,
    );
    const { rows, unresolved } = await lookThroughAllocation(
      [
        pos({
          a: 100,
          underlying: [
            { slugs: ['cash'], percentage: 50 },
            { slugs: ['unmapped-slug'], percentage: 50 },
          ],
        }),
      ],
      classify,
      CW,
    );
    expect(classify).toHaveBeenCalledTimes(1);
    expect(classify).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'unmapped-slug', nombre: 'Position' }),
    );
    expect(rows).toEqual([
      { dRow: 59, fraction: 0.5 }, // from the classifier
      { dRow: 89, fraction: 0.5 }, // cash
    ]);
    expect(unresolved).toEqual([]);
  });

  it('leaves an unresolvable share unallocated and reports it (D can sum < 1)', async () => {
    const { rows, unresolved } = await lookThroughAllocation(
      [
        pos({
          a: 100,
          underlying: [
            { slugs: ['cash'], percentage: 70 },
            { slugs: ['mystery'], percentage: 30 },
          ],
        }),
      ],
      neverClassify, // returns null -> cannot resolve
      CW,
    );
    expect(rows).toEqual([{ dRow: 89, fraction: 0.7 }]);
    expect(unresolved).toEqual(['mystery']);
    expect(rows.reduce((s, r) => s + r.fraction, 0)).toBeCloseTo(0.7, 12);
  });

  it('falls back to a valid sub when there is no underlying breakdown', async () => {
    const classify = vi.fn<LeafClassifier>(async () => null);
    const { rows } = await lookThroughAllocation(
      [pos({ a: 100, sub: 'pub-rv-us-large' })],
      classify,
      CW,
    );
    expect(rows).toEqual([{ dRow: 59, fraction: 1 }]);
    expect(classify).not.toHaveBeenCalled();
  });

  it('classifies by name when there is neither underlying nor a valid sub', async () => {
    const classify = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const { rows } = await lookThroughAllocation(
      [pos({ a: 100, n: 'Fondo Raro', sub: null })],
      classify,
      CW,
    );
    expect(classify).toHaveBeenCalledWith(
      expect.objectContaining({ nombre: 'Fondo Raro' }),
    );
    expect(rows).toEqual([{ dRow: 89, fraction: 1 }]);
  });

  it('parses an underlying breakdown given as a JSON string', async () => {
    const { rows } = await lookThroughAllocation(
      [pos({ a: 100, underlying: JSON.stringify([{ slugs: ['cash'], percentage: 100 }]) })],
      neverClassify,
      CW,
    );
    expect(rows).toEqual([{ dRow: 89, fraction: 1 }]);
  });

  it('throws on an empty portfolio', async () => {
    await expect(lookThroughAllocation([], neverClassify, CW)).rejects.toThrow(/al menos una posición/);
  });

  it('dedupes repeated unresolved slugs (aggregate)', async () => {
    const { unresolved } = await lookThroughAllocation(
      [
        pos({ a: 50, underlying: [{ slugs: ['mystery'], percentage: 100 }] }),
        pos({ a: 50, underlying: [{ slugs: ['mystery'], percentage: 100 }] }),
      ],
      neverClassify,
      CW,
    );
    expect(unresolved).toEqual(['mystery']);
  });
});

describe('classifyPositionsToTemplate', () => {
  it('reports per product the template leaves it maps to, with within-product portions', async () => {
    const result = await classifyPositionsToTemplate(
      [
        pos({
          n: 'Fondo Mixto',
          a: 10,
          underlying: [
            { slugs: ['private-credit-senior'], percentage: 80 },
            { slugs: ['club-deals-real-estate-peru'], percentage: 20 },
          ],
        }),
      ],
      neverClassify,
      CW,
    );
    expect(result).toHaveLength(1);
    const pc = result[0];
    expect(pc.nombre).toBe('Fondo Mixto');
    expect(pc.peso).toBe(10);
    expect(pc.unresolved).toEqual([]);
    expect(pc.leaves).toEqual([
      {
        dRow: 28,
        leafId: 'mp-deuda-privada',
        categoria: 'Mercados Privados',
        rubro: 'Deuda Privada',
        sub: 'Private Debt',
        portion: 0.8,
      },
      {
        dRow: 45,
        leafId: 'cd-real-estate-peru',
        categoria: 'Club Deals',
        rubro: 'Real Estate',
        sub: 'Perú',
        portion: 0.2,
      },
    ]);
  });

  it('uses a valid sub (portion 1) when there is no underlying breakdown', async () => {
    const [pc] = await classifyPositionsToTemplate(
      [pos({ n: 'ETF', a: 5, sub: 'pub-rv-us-large' })],
      neverClassify,
      CW,
    );
    expect(pc.leaves).toEqual([
      {
        dRow: 59,
        leafId: 'pub-rv-us-large',
        categoria: 'Mercados Públicos',
        rubro: 'Renta Variable Mercados Publicos',
        sub: 'US Large Cap',
        portion: 1,
      },
    ]);
  });

  it('lists a per-product unresolved slug and keeps the resolved leaves', async () => {
    const [pc] = await classifyPositionsToTemplate(
      [
        pos({
          n: 'Parcial',
          a: 8,
          underlying: [
            { slugs: ['cash'], percentage: 60 },
            { slugs: ['mystery'], percentage: 40 },
          ],
        }),
      ],
      neverClassify,
      CW,
    );
    expect(pc.leaves.map((l) => l.leafId)).toEqual(['cash-depositos-mm']);
    expect(pc.unresolved).toEqual(['mystery']);
  });

  it('is the basis for the aggregate (same dRow fractions)', async () => {
    const posiciones = [
      pos({ a: 50, underlying: [{ slugs: ['us-large-cap'], percentage: 100 }] }),
      pos({
        a: 50,
        underlying: [
          { slugs: ['us-large-cap'], percentage: 40 },
          { slugs: ['cash'], percentage: 60 },
        ],
      }),
    ];
    const agg = await lookThroughAllocation(posiciones, neverClassify, CW);
    expect(agg.rows).toEqual([
      { dRow: 59, fraction: 0.7 },
      { dRow: 89, fraction: 0.3 },
    ]);
  });
});
