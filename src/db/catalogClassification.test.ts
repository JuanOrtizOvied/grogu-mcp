import { describe, it, expect } from 'vitest';
import type { QueryExecutor } from './pool.js';
import { getCatalogClassification } from './catalogClassification.js';

const AC = [{ name: 'Mercados Privados', percentage: 80.2 }];
const UN = [{ name: 'Private Credit Senior', percentage: 32.4 }];

describe('getCatalogClassification', () => {
  it('looks up by code (exact) when a code is given', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const exec: QueryExecutor = async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [{ asset_class: AC, underlying: UN }] };
    };
    const out = await getCatalogClassification(exec, { code: 'BD-00237', name: 'whatever' });
    expect(calls[0].sql).toMatch(/WHERE code = \$1/i);
    expect(calls[0].params).toEqual(['BD-00237']);
    expect(out).toEqual({ asset_class: AC, underlying: UN });
  });

  it('falls back to a fuzzy name match when there is no code', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const exec: QueryExecutor = async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [{ asset_class: AC, underlying: UN, score: 0.8 }] };
    };
    const out = await getCatalogClassification(exec, { name: 'Sabbi Oportunidad' });
    expect(calls[0].sql).toMatch(/word_similarity/i);
    expect(out).toEqual({ asset_class: AC, underlying: UN });
  });

  it('returns null when the name match is below threshold', async () => {
    const exec: QueryExecutor = async () => ({ rows: [{ asset_class: AC, underlying: UN, score: 0.2 }] });
    expect(await getCatalogClassification(exec, { name: 'xyz' })).toBeNull();
  });

  it('falls back to name when the code is not found', async () => {
    const seen: string[] = [];
    const exec: QueryExecutor = async (sql) => {
      seen.push(sql);
      if (/WHERE code/i.test(sql)) return { rows: [] };
      return { rows: [{ asset_class: AC, underlying: UN, score: 0.9 }] };
    };
    const out = await getCatalogClassification(exec, { code: 'NOPE', name: 'Sabbi Oportunidad' });
    expect(seen.length).toBe(2);
    expect(out).toEqual({ asset_class: AC, underlying: UN });
  });

  it('returns null with neither code nor name', async () => {
    const exec: QueryExecutor = async () => ({ rows: [] });
    expect(await getCatalogClassification(exec, {})).toBeNull();
  });
});
