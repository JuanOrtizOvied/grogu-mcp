import { describe, it, expect, vi } from 'vitest';
import { makeExecutor } from './pool.js';

describe('makeExecutor', () => {
  it('builds an executor that delegates to the pool and a close that ends it', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ ok: 1 }] });
    const end = vi.fn().mockResolvedValue(undefined);
    const poolFactory = vi.fn(() => ({ query, end }) as never);

    const { executor, close } = makeExecutor('postgres://u:p@h:5432/db', { max: 3, poolFactory });

    // The pool is built once from the given connection string and pool size.
    expect(poolFactory).toHaveBeenCalledWith('postgres://u:p@h:5432/db', 3);

    const res = await executor('SELECT 1 WHERE x = $1', [42]);
    expect(query).toHaveBeenCalledWith('SELECT 1 WHERE x = $1', [42]);
    expect(res.rows[0].ok).toBe(1);

    await close();
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('defaults the pool size when max is omitted', () => {
    const poolFactory = vi.fn(() => ({ query: vi.fn(), end: vi.fn() }) as never);
    makeExecutor('postgres://u:p@h:5432/db', { poolFactory });
    expect(poolFactory).toHaveBeenCalledWith('postgres://u:p@h:5432/db', 5);
  });
});
