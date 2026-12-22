import { describe, it, expect, vi } from 'vitest';
import { savePortfolio, getPortfolio } from './portfolios.js';

const queueExec = (...responses: unknown[][]) => {
  const fn = vi.fn();
  for (const rows of responses) fn.mockResolvedValueOnce({ rows });
  return fn;
};

describe('savePortfolio', () => {
  it('upserts, checks the baseline, versions, deletes, then inserts one row per item', async () => {
    const exec = queueExec([{ id: 'p-1' }], [], [], [], [], []);
    const r = await savePortfolio(
      exec,
      'u-1',
      [
        { producto: 'Fondo A', ticker_isin: 'US1', monto: 100, moneda: 'USD', custodio: 'X', metadata: { k: 1 } },
        { producto: 'Fondo B' },
      ],
    );
    expect(r).toEqual({ portfolioId: 'p-1', count: 2 });
    expect(exec).toHaveBeenCalledTimes(6);
    expect(exec.mock.calls[0][0]).toContain('INSERT INTO portfolios');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', null]);
    expect(exec.mock.calls[1][0]).toMatch(/SELECT[\s\S]*portfolio_items[\s\S]*NOT EXISTS/); // stored before versioning?
    expect(exec.mock.calls[1][1]).toEqual(['u-1', 'default', 'p-1']);
    expect(exec.mock.calls[2][0]).toContain('INSERT INTO portfolio_versions'); // the new portfolio
    expect(exec.mock.calls[3][0]).toContain('DELETE FROM portfolio_items');
    expect(exec.mock.calls[3][1]).toEqual(['p-1']);
    expect(exec.mock.calls[4][0]).toContain('INSERT INTO portfolio_items');
    expect(exec.mock.calls[4][1]).toEqual(['p-1', 'Fondo A', 'US1', 100, 'USD', 'X', '{"k":1}']);
    expect(exec.mock.calls[5][1]).toEqual(['p-1', 'Fondo B', null, null, null, null, null]);
  });

  it('keeps a portfolio stored before versioning as version 1: weights instead of amounts, clean descriptions', async () => {
    const exec = queueExec(
      [{ id: 'p-1' }],
      [
        { producto: 'A', metadata: { n: 'A', a: 300, d: 'Monto invertido USD 300,000' } },
        { producto: 'B', metadata: { n: 'B', a: 100 } },
        { producto: 'C', metadata: null },
        { producto: 'D', metadata: { n: 'D', peso: 12 } },
      ],
    );
    exec.mockResolvedValue({ rows: [] });
    await savePortfolio(exec, 'u-1', []);
    const [sql, params] = exec.mock.calls[2];
    expect(sql).toMatch(/INSERT INTO portfolio_versions[\s\S]*ON CONFLICT DO NOTHING/);
    expect(JSON.parse(params[2]).map((i: { metadata: unknown }) => i.metadata)).toEqual([
      { n: 'A', peso: 75, d: 'Monto invertido [monto]' },
      { n: 'B', peso: 25 },
      null,
      { n: 'D', peso: 12 },
    ]);
  });

  it('never stores amounts, not even inside a description, in versions or items', async () => {
    const exec = queueExec([{ id: 'p-1' }]);
    exec.mockResolvedValue({ rows: [] });
    await savePortfolio(exec, 'u-1', [
      { producto: 'Fondo A', monto: 100, metadata: { n: 'Fondo A', a: 777, monto: 888, peso: 40, d: 'Invertí 2 millones' } },
    ]);
    expect(JSON.parse(exec.mock.calls[2][1][2])).toEqual([
      {
        producto: 'Fondo A', ticker_isin: null, moneda: null, custodio: null,
        metadata: { n: 'Fondo A', peso: 40, d: 'Invertí [monto]' },
      },
    ]);
    expect(JSON.parse(exec.mock.calls[4][1][6]).d).toBe('Invertí [monto]');
  });

  it('does not add a version when nothing changed', async () => {
    const exec = queueExec([{ id: 'p-1' }]);
    exec.mockResolvedValue({ rows: [] });
    await savePortfolio(exec, 'u-1', []);
    expect(exec.mock.calls[2][0]).toContain('IS DISTINCT FROM');
  });

  it('retries the version when a simultaneous save took the number, instead of losing the portfolio', async () => {
    let clash = true;
    const exec = vi.fn(async (sql: string) => {
      if (sql.includes('IS DISTINCT FROM') && clash) {
        clash = false;
        throw Object.assign(new Error('dup'), { code: '23505' });
      }
      return { rows: sql.includes('INTO portfolios') ? [{ id: 'p-1' }] : [] };
    });
    await savePortfolio(exec, 'u-1', [{ producto: 'A' }]);
    expect(exec.mock.calls.filter(([s]) => s.includes('IS DISTINCT FROM'))).toHaveLength(2);
    expect(exec.mock.calls.at(-1)![0]).toContain('INSERT INTO portfolio_items');
  });

  it('records whether the portfolio is complete, in the current one and in its version', async () => {
    const exec = queueExec([{ id: 'p-1', completo: false }]);
    exec.mockResolvedValue({ rows: [] });
    await savePortfolio(exec, 'u-1', [{ producto: 'A' }], false);
    expect(exec.mock.calls[0][0]).toContain('completo');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', false]);
    expect(exec.mock.calls[2][0]).toMatch(/completo/);
    expect(exec.mock.calls[2][1][3]).toBe(false);
  });

  it('cleans amounts from the name and custodian columns too', async () => {
    const exec = vi.fn(async (sql: string, _p: unknown[]) => ({ rows: sql.includes('INTO portfolios') ? [{ id: 'p-1', completo: null }] : [] }));
    await savePortfolio(exec, 'u-1', [{ producto: 'Depto USD 350,000', custodio: 'Banco S/ 50 mil', metadata: { n: 'Depto USD 350,000', peso: 1 } }]);
    const escrito = JSON.stringify(exec.mock.calls.map((c) => c[1]));
    expect(escrito).toContain('Depto [monto]');
    expect(escrito).not.toMatch(/350|50 mil/);
  });

  it('keeps an earlier "complete" answer when it is not said again, also in the version', async () => {
    const exec = vi.fn(async (sql: string, _p: unknown[]) => ({ rows: sql.includes('INTO portfolios') ? [{ id: 'p-1', completo: true }] : [] }));
    await savePortfolio(exec, 'u-1', [{ producto: 'A' }]);
    expect(exec.mock.calls[0][0]).toContain('COALESCE(EXCLUDED.completo, portfolios.completo)');
    const version = exec.mock.calls.find((c) => c[0].includes('IS DISTINCT FROM'))!;
    expect(version[1][3]).toBe(true);
  });

  it('uses a custom portfolio name', async () => {
    const exec = queueExec([{ id: 'p-2' }], [], [], []);
    await savePortfolio(exec, 'u-1', [], null, 'alt');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'alt', null]);
  });

  it('throws on empty userId', async () => {
    await expect(savePortfolio(queueExec(), ' ', [])).rejects.toThrow('userId es obligatorio');
  });

  it('throws on empty producto before touching the db', async () => {
    const exec = queueExec();
    await expect(savePortfolio(exec, 'u-1', [{ producto: ' ' }])).rejects.toThrow('producto es obligatorio');
    expect(exec).not.toHaveBeenCalled();
  });
});

describe('getPortfolio', () => {
  it('returns null when there is no portfolio', async () => {
    expect(await getPortfolio(queueExec([]), 'u-1')).toBeNull();
  });

  it('returns the items when present', async () => {
    const items = [{ producto: 'Fondo A', ticker_isin: null, monto: 1, moneda: 'USD', custodio: null, metadata: null }];
    const exec = queueExec([{ id: 'p-1', completo: false, version: 4 }], items);
    const r = await getPortfolio(exec, 'u-1');
    expect(r).toEqual({ portfolioId: 'p-1', items, completo: false, version: 4 });
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
    expect(exec.mock.calls[1][1]).toEqual(['p-1']);
  });

  it('throws on empty userId', async () => {
    await expect(getPortfolio(queueExec(), '')).rejects.toThrow('userId es obligatorio');
  });
});

describe('version numbers after a reset', () => {
  it('count archived portfolios too, so a newer portfolio always has a higher number', async () => {
    const sqls: string[] = [];
    const exec = async (sql: string) => {
      sqls.push(sql);
      return { rows: sql.includes('RETURNING id, completo') ? [{ id: 'pf', completo: null }] : [] };
    };
    await savePortfolio(exec, 'u1', []);
    const insert = sqls.find((q) => q.startsWith('INSERT INTO portfolio_versions (user_id, name, items, completo'));
    expect(insert).toContain('(SELECT MAX(version) FROM portfolio_versions WHERE user_id = $1)');
  });
});
