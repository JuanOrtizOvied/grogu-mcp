import { describe, it, expect, vi } from 'vitest';
import { savePortfolio, getPortfolio } from './portfolios.js';

const queueExec = (...responses: unknown[][]) => {
  const fn = vi.fn();
  for (const rows of responses) fn.mockResolvedValueOnce({ rows });
  return fn;
};

describe('savePortfolio', () => {
  it('upserts, deletes, then inserts one row per item', async () => {
    const exec = queueExec([{ id: 'p-1' }], [], [], []);
    const r = await savePortfolio(
      exec,
      'u-1',
      [
        { producto: 'Fondo A', ticker_isin: 'US1', monto: 100, moneda: 'USD', custodio: 'X', metadata: { k: 1 } },
        { producto: 'Fondo B' },
      ],
    );
    expect(r).toEqual({ portfolioId: 'p-1', count: 2 });
    expect(exec).toHaveBeenCalledTimes(4);
    expect(exec.mock.calls[0][0]).toContain('INSERT INTO portfolios');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
    expect(exec.mock.calls[1][0]).toContain('DELETE FROM portfolio_items');
    expect(exec.mock.calls[1][1]).toEqual(['p-1']);
    expect(exec.mock.calls[2][0]).toContain('INSERT INTO portfolio_items');
    expect(exec.mock.calls[2][1]).toEqual(['p-1', 'Fondo A', 'US1', 100, 'USD', 'X', '{"k":1}']);
    expect(exec.mock.calls[3][1]).toEqual(['p-1', 'Fondo B', null, null, null, null, null]);
  });

  it('uses a custom portfolio name', async () => {
    const exec = queueExec([{ id: 'p-2' }], []);
    await savePortfolio(exec, 'u-1', [], 'alt');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'alt']);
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
    const exec = queueExec([{ id: 'p-1' }], items);
    const r = await getPortfolio(exec, 'u-1');
    expect(r).toEqual({ portfolioId: 'p-1', items });
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
    expect(exec.mock.calls[1][1]).toEqual(['p-1']);
  });

  it('throws on empty userId', async () => {
    await expect(getPortfolio(queueExec(), '')).rejects.toThrow('userId es obligatorio');
  });
});
