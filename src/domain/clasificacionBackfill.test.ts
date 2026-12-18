import { describe, it, expect, vi } from 'vitest';
import { computeClasificacionUpdates, type ItemMeta } from './clasificacionBackfill.js';
import type { LeafClassifier } from './lookThrough.js';

const CW: Record<string, string> = {};

const item = (id: string, metadata: Record<string, unknown> | null): ItemMeta => ({ id, metadata });
const base = (n: string, extra: Record<string, unknown> = {}) => ({ n, peso: 10, c: 'Renta Fija', g: 'EEUU', liq: 'Alta', ...extra });

describe('computeClasificacionUpdates', () => {
  it('classifies items without a stored classification and merges (preserving other metadata)', async () => {
    const classify = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const items = [item('1', base('Cuenta', { sub: null }))];
    const { updates, stats } = await computeClasificacionUpdates(items, classify, CW);
    expect(stats.candidatos).toBe(1);
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe('1');
    expect(updates[0].metadata.n).toBe('Cuenta'); // preserved
    expect(updates[0].metadata.peso).toBe(10); // preserved
    const leaves = updates[0].metadata.clasificacionTemplate as Array<{ leafId: string }>;
    expect(leaves[0].leafId).toBe('cash-depositos-mm');
    expect(updates[0].metadata.sinClasificar).toEqual([]);
  });

  it('skips items already persisted AND resolved, without calling the classifier for them', async () => {
    const classify = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const items = [
      item('1', base('Resuelto', { clasificacionTemplate: [{ leafId: 'cash-depositos-mm', portion: 1 }], sinClasificar: [] })),
    ];
    const { updates, stats } = await computeClasificacionUpdates(items, classify, CW);
    expect(updates).toHaveLength(0);
    expect(stats.candidatos).toBe(0);
    expect(classify).not.toHaveBeenCalled();
  });

  it('RETRIES an item that is persisted but left unresolved', async () => {
    const classify = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const items = [item('1', base('Pendiente', { sub: null, clasificacionTemplate: [], sinClasificar: ['x'] }))];
    const { updates } = await computeClasificacionUpdates(items, classify, CW);
    expect(updates).toHaveLength(1);
    expect(classify).toHaveBeenCalled();
  });

  it('with force, reclassifies even resolved items', async () => {
    const classify = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const items = [
      item('1', base('Resuelto', { sub: null, clasificacionTemplate: [{ leafId: 'pub-rv-us-large', portion: 1 }], sinClasificar: [] })),
    ];
    const { updates } = await computeClasificacionUpdates(items, classify, CW, { force: true });
    expect(updates).toHaveLength(1);
    const leaves = updates[0].metadata.clasificacionTemplate as Array<{ leafId: string }>;
    expect(leaves[0].leafId).toBe('cash-depositos-mm');
  });

  it('skips items with no usable metadata (no product name)', async () => {
    const classify = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const { updates, stats } = await computeClasificacionUpdates([item('1', null), item('2', { peso: 5 })], classify, CW);
    expect(updates).toHaveLength(0);
    expect(stats.candidatos).toBe(0);
  });

  it('skips LEGACY rows the live app ignores: no `peso`, only an old absolute `a`', async () => {
    const classify = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    // legacy schema: weight-as-`a`, no `peso`, but a valid `sub` — itemsToPosiciones drops these
    const legacy = item('1', { n: 'Cash USD', c: 'Cash', g: 'EEUU', liq: 'Alta', a: 0.06, sub: 'cash-depositos-mm' });
    const { updates, stats } = await computeClasificacionUpdates([legacy], classify, CW);
    expect(updates).toHaveLength(0);
    expect(stats.candidatos).toBe(0);
    expect(classify).not.toHaveBeenCalled();
  });

  it('skips items with an invalid liquidez (not a live position)', async () => {
    const classify = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const bad = item('1', base('X', { liq: 'Altísima', sub: null }));
    const { updates } = await computeClasificacionUpdates([bad], classify, CW);
    expect(updates).toHaveLength(0);
  });

  it('counts how many candidates stayed unresolved', async () => {
    const classify = vi.fn<LeafClassifier>(async () => null); // nothing resolves
    const items = [item('1', base('Raro', { sub: null }))];
    const { updates, stats } = await computeClasificacionUpdates(items, classify, CW);
    expect(updates).toHaveLength(1);
    expect(stats.sinResolver).toBe(1);
    expect(updates[0].metadata.clasificacionTemplate).toEqual([]);
  });
});
