import { describe, it, expect, vi } from 'vitest';
import { purgePortfolioMontos, purgeInteractionMontos, purgeEtiquetaMontos, purgeVersionMontos, purgeAllMontos, soloContar } from './purgeMontos.js';
import type { QueryExecutor } from './pool.js';

type Row = Record<string, unknown>;

function fakeExec(select: { portfolio_items?: Row[]; portfolio_versions?: Row[]; interactions?: Row[] }) {
  const updates: Array<{ sql: string; params: unknown[] }> = [];
  const exec: QueryExecutor = async (sql: string, params: unknown[] = []) => {
    if (/^\s*update/i.test(sql)) {
      updates.push({ sql, params });
      return { rows: [] } as never;
    }
    if (/from\s+portfolio_items/i.test(sql)) return { rows: select.portfolio_items ?? [] } as never;
    if (/from\s+portfolio_versions/i.test(sql)) return { rows: select.portfolio_versions ?? [] } as never;
    if (/from\s+interactions/i.test(sql)) return { rows: select.interactions ?? [] } as never;
    return { rows: [] } as never;
  };
  return { exec, updates };
}

describe('purgePortfolioMontos', () => {
  it('nulls monto, drops `a` from metadata and backfills peso from existing amounts', async () => {
    const items: Row[] = [
      { id: 1, portfolio_id: 'pf1', monto: 600, metadata: { n: 'NVIDIA', c: 'RV', g: 'EEUU', liq: 'Baja', a: 600 } },
      { id: 2, portfolio_id: 'pf1', monto: 400, metadata: { n: 'Bono', c: 'RF', g: 'Perú', liq: 'Media', a: 400 } },
    ];
    const { exec, updates } = fakeExec({ portfolio_items: items });
    const n = await purgePortfolioMontos(exec);
    expect(n).toBe(2);

    const u1 = updates.find((u) => u.params[0] === 1)!;
    expect(u1.sql).toMatch(/update\s+portfolio_items/i);
    expect(u1.sql).toMatch(/monto\s*=\s*NULL/i);
    const meta1 = JSON.parse(u1.params[1] as string);
    expect(meta1).not.toHaveProperty('a');
    expect(meta1.peso).toBe(60);
    const meta2 = JSON.parse(updates.find((u) => u.params[0] === 2)!.params[1] as string);
    expect(meta2.peso).toBe(40);
  });

  it('is idempotent: skips rows already purged (no `a`, monto null)', async () => {
    const items: Row[] = [
      { id: 3, portfolio_id: 'pf1', monto: null, metadata: { n: 'Done', c: 'RF', g: 'Perú', liq: 'Media', peso: 100 } },
    ];
    const { exec, updates } = fakeExec({ portfolio_items: items });
    const n = await purgePortfolioMontos(exec);
    expect(n).toBe(0);
    expect(updates).toHaveLength(0);
  });

  it('falls back to the monto column when metadata has no `a`', async () => {
    const items: Row[] = [
      { id: 4, portfolio_id: 'pf2', monto: 100, metadata: { n: 'X', c: 'RV', g: 'EEUU', liq: 'Alta' } },
    ];
    const { exec, updates } = fakeExec({ portfolio_items: items });
    const n = await purgePortfolioMontos(exec);
    expect(n).toBe(1);
    const meta = JSON.parse(updates[0].params[1] as string);
    expect(meta.peso).toBe(100); // only item -> 100%
  });
});

describe('purge of amounts written in descriptions', () => {
  const D = 'Monto invertido USD 125,000.40';
  const LIMPIO = 'Monto invertido [monto]';

  it('cleans stored items without touching their weight', async () => {
    const { exec, updates } = fakeExec({ portfolio_items: [{ id: 1, portfolio_id: 'p', monto: null, metadata: { n: 'A', peso: 30, d: D } }] });
    expect(await purgePortfolioMontos(exec)).toBe(1);
    expect(JSON.parse(updates[0].params[1] as string)).toEqual({ n: 'A', peso: 30, d: LIMPIO });
  });

  it('cleans versions and skips the ones already clean', async () => {
    const { exec, updates } = fakeExec({
      portfolio_versions: [
        { id: 1, items: [{ producto: 'A', metadata: { peso: 30, d: D } }, { producto: 'B', metadata: null }] },
        { id: 2, items: [{ producto: 'A', metadata: { peso: 30, d: LIMPIO } }] },
      ],
    });
    expect(await purgeVersionMontos(exec)).toBe(1);
    expect(updates).toHaveLength(1);
    expect(JSON.parse(updates[0].params[1] as string)[0]).toEqual({ producto: 'A', metadata: { peso: 30, d: LIMPIO } });
  });

  it('cleans the interaction log', async () => {
    const { exec, updates } = fakeExec({ interactions: [{ id: 1, args: { posiciones: [{ n: 'A', d: D }] } }] });
    expect(await purgeInteractionMontos(exec)).toBe(1);
    expect(JSON.parse(updates[0].params[1] as string).posiciones).toEqual([{ n: 'A', d: LIMPIO }]);
  });

  it('counting mode reports the same numbers and writes nothing', async () => {
    const { exec, updates } = fakeExec({ interactions: [{ id: 1, args: { posiciones: [{ n: 'A', d: D }] } }] });
    expect(await purgeAllMontos(soloContar(exec))).toEqual({ portfolioItems: 0, portfolioLabels: 0, portfolioVersions: 0, interactions: 1 });
    expect(updates).toHaveLength(0);
  });
});

describe('purgeInteractionMontos', () => {
  it('cleans amounts in old canon questions, not product names', async () => {
    const { exec, updates } = fakeExec({
      interactions: [
        { id: 1, tool: 'consultar_canon', args: { consulta: 'tengo 80000' } },
        { id: 2, tool: 'buscar_producto', args: { consulta: 'Fondo 500000' } },
      ],
    });
    expect(await purgeInteractionMontos(exec)).toBe(1);
    expect(updates[0].params).toEqual([1, '{"consulta":"tengo [monto]"}']);
  });

  it('strips a/monto from every position in a logged `posiciones` array', async () => {
    const rows: Row[] = [
      { id: 10, args: { titulo: 'x', posiciones: [{ n: 'A', c: 'RV', a: 600, monto: 600 }] } },
      { id: 11, args: { consulta: 'nada' } }, // no posiciones -> skip
      { id: 12, args: { posiciones: [{ n: 'B', c: 'RF' }] } }, // already clean -> skip
    ];
    const { exec, updates } = fakeExec({ interactions: rows });
    const n = await purgeInteractionMontos(exec);
    expect(n).toBe(1);
    const u = updates.find((x) => x.params[0] === 10)!;
    expect(u.sql).toMatch(/update\s+interactions/i);
    const args = JSON.parse(u.params[1] as string);
    expect(args.posiciones[0]).toEqual({ n: 'A', c: 'RV' });
    expect(updates).toHaveLength(1);
  });
});

describe('purgeAllMontos', () => {
  it('runs both purges and returns counts', async () => {
    const { exec } = fakeExec({
      portfolio_items: [{ id: 1, portfolio_id: 'p', producto: 'A', monto: 10, metadata: { n: 'A', c: 'RV', g: 'EEUU', liq: 'Alta', a: 10 } }],
      interactions: [{ id: 2, args: { posiciones: [{ n: 'A', a: 1 }] } }],
    });
    const r = await purgeAllMontos(exec);
    expect(r).toEqual({ portfolioItems: 1, portfolioLabels: 0, portfolioVersions: 0, interactions: 1 });
  });
});

describe('purgeEtiquetaMontos', () => {
  it('cleans amounts from name and custodian, leaving real product names alone', async () => {
    const exec = vi.fn(async (sql: string, _p: unknown[]) => ({
      rows: sql.startsWith('SELECT')
        ? [{ id: 1, producto: 'Depto USD 350,000', custodio: null }, { id: 2, producto: 'Bono 6.909% 27', custodio: 'BCP' }]
        : [],
    }));
    expect(await purgeEtiquetaMontos(exec)).toBe(1);
    expect(exec.mock.calls[1][1]).toEqual([1, 'Depto [monto]', null]);
  });
});
