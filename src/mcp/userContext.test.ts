import { describe, it, expect, vi } from 'vitest';
import {
  mapPositionsToItems,
  itemsToPosiciones,
  mergeClasificacion,
  authSub,
  recordToolCall,
  guardarResultado,
  type PersistenceDeps,
} from './userContext.js';
import type { PositionClassification } from '../domain/lookThrough.js';

function fakeDeps(over: Partial<PersistenceDeps> = {}): PersistenceDeps {
  return {
    upsertUser: vi.fn(async () => ({ id: 'user-1' })),
    logInteraction: vi.fn(async () => null),
    saveInteractionResult: vi.fn(async () => undefined),
    savePortfolio: vi.fn(async () => ({})),
    getPortfolio: vi.fn(async () => null),
    saveManifesto: vi.fn(async () => ({ manifestoId: 'm1', version: 1 })),
    getManifesto: vi.fn(async () => null),
    listManifestoVersions: vi.fn(async () => []),
    getManifestoVersion: vi.fn(async () => null),
    restoreManifesto: vi.fn(async () => ({ version: 1 })),
    getConversation: vi.fn(async () => ({ turnos: [], temas: [] })),
    applyTurnPlan: vi.fn(async () => undefined),
    ...over,
  };
}

const extraWithAuth = { authInfo: { clientId: 'auth0|abc', token: 't', scopes: [], extra: { email: 'a@b.co' } } };

describe('mapPositionsToItems', () => {
  it('never persists the amount: no monto column, no `a` in metadata, stores relative weight (peso)', () => {
    const p = { n: 'NVIDIA', c: 'Renta variable', a: 600, g: 'EEUU', liq: 'Baja', cust: 'IBKR' };
    const p2 = { n: 'Bono', c: 'Renta fija', a: 400, g: 'Perú', liq: 'Media' };
    const items = mapPositionsToItems([p, p2] as never);

    expect(items[0].producto).toBe('NVIDIA');
    expect(items[0].ticker_isin).toBeNull();
    expect(items[0].moneda).toBe('USD');
    expect(items[0].custodio).toBe('IBKR');
    // Amount must NOT be persisted anywhere.
    expect(items[0].monto).toBeNull();
    const meta0 = items[0].metadata as Record<string, unknown>;
    expect(meta0).not.toHaveProperty('a');
    expect(meta0).not.toHaveProperty('monto');
    // Relative weight is persisted instead (600/1000 = 60%, 400/1000 = 40%).
    expect(meta0.peso).toBe(60);
    expect((items[1].metadata as Record<string, unknown>).peso).toBe(40);
    expect(items[1].custodio).toBeNull();
  });

  it('stores given weights as they are when there are no amounts', () => {
    const items = mapPositionsToItems([{ n: 'A', a: 60 }, { n: 'B', a: 30 }], { proporciones: true });
    expect(items.map((i) => (i.metadata as { peso: number }).peso)).toEqual([60, 30]);
  });

  it('weights are 0 when the total is 0 (no division by zero)', () => {
    const items = mapPositionsToItems([{ n: 'X', c: 'RV', a: 0, g: 'EEUU', liq: 'Baja' }] as never);
    expect((items[0].metadata as Record<string, unknown>).peso).toBe(0);
    expect(items[0].monto).toBeNull();
  });
});

describe('itemsToPosiciones', () => {
  const stored = { n: 'NVIDIA', c: 'Renta variable', g: 'EEUU', liq: 'Baja', cust: 'IBKR', ret: [0.1, 0.12], peso: 100 };

  it('rebuilds positions from metadata, reconstructing `a` from the stored weight (peso)', () => {
    const items = [{ producto: 'NVIDIA', monto: null, custodio: 'IBKR', metadata: stored }];
    expect(itemsToPosiciones(items as never)).toEqual([
      { n: 'NVIDIA', c: 'Renta variable', g: 'EEUU', liq: 'Baja', cust: 'IBKR', ret: [0.1, 0.12], a: 100 },
    ]);
  });

  it('never surfaces an absolute amount: ignores a legacy stored `a` and skips items without peso', () => {
    const legacy = { n: 'A', c: 'RV', g: 'EEUU', liq: 'Baja', a: 600 }; // old row: has `a`, no peso
    expect(itemsToPosiciones([{ producto: 'A', metadata: legacy }] as never)).toEqual([]);
  });

  it('skips items whose metadata lacks dashboard-required fields', () => {
    const items = [
      { producto: 'A', monto: null, custodio: null, metadata: { n: 'A', peso: 50 } }, // missing c/g/liq
      { producto: 'B', monto: null, custodio: null, metadata: null }, // no metadata (legacy)
      { producto: 'C', monto: null, custodio: null, metadata: stored }, // valid
    ];
    expect(itemsToPosiciones(items as never)).toEqual([
      { n: 'NVIDIA', c: 'Renta variable', g: 'EEUU', liq: 'Baja', cust: 'IBKR', ret: [0.1, 0.12], a: 100 },
    ]);
  });

  it('hides amounts written in descriptions stored earlier', () => {
    const items = [{ producto: 'A', metadata: { ...stored, d: 'Monto invertido USD 125,000.40' } }];
    expect(itemsToPosiciones(items as never)[0].d).toBe('Monto invertido [monto]');
  });

  it('reloads a position whose liquidity is unknown', () => {
    expect(itemsToPosiciones([{ producto: 'A', metadata: { ...stored, liq: 'Sin dato' } }] as never)).toHaveLength(1);
  });

  it('rejects an invalid liquidity value', () => {
    const bad = { n: 'X', c: 'RV', g: 'EEUU', liq: 'Altísima', peso: 100 };
    expect(itemsToPosiciones([{ producto: 'X', metadata: bad }] as never)).toEqual([]);
  });

  it('returns an empty array for no items', () => {
    expect(itemsToPosiciones([])).toEqual([]);
  });
});

describe('authSub', () => {
  it('returns null without authInfo', () => {
    expect(authSub(undefined)).toBeNull();
    expect(authSub({})).toBeNull();
  });
  it('returns sub and email with authInfo', () => {
    expect(authSub(extraWithAuth)).toEqual({ sub: 'auth0|abc', email: 'a@b.co' });
  });
});

describe('recordToolCall', () => {
  it('upserts the user then logs the interaction', async () => {
    const deps = fakeDeps();
    const user = await recordToolCall(deps, extraWithAuth, 'consultar_canon', { consulta: 'x' });
    expect(user).toEqual({ id: 'user-1' });
    expect(deps.upsertUser).toHaveBeenCalledWith({ oauth_sub: 'auth0|abc', email: 'a@b.co' });
    expect(deps.logInteraction).toHaveBeenCalledWith({ userId: 'user-1', tool: 'consultar_canon', args: { consulta: 'x' } });
  });
  it('does nothing and returns null when anonymous', async () => {
    const deps = fakeDeps();
    expect(await recordToolCall(deps, {}, 't', {})).toBeNull();
    expect(deps.upsertUser).not.toHaveBeenCalled();
    expect(deps.logInteraction).not.toHaveBeenCalled();
  });
  it('a failed log entry does not block the person', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const deps = fakeDeps({ logInteraction: vi.fn(async () => { throw new Error('db down'); }) });
    expect(await recordToolCall(deps, extraWithAuth, 't', {})).toEqual({ id: 'user-1' });
    err.mockRestore();
  });
  it('swallows persistence failures', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const deps = fakeDeps({ upsertUser: vi.fn(async () => { throw new Error('db down'); }) });
    await expect(recordToolCall(deps, extraWithAuth, 't', {})).resolves.toBeNull();
    err.mockRestore();
  });
});

describe('mergeClasificacion', () => {
  const leaf = (leafId: string, dRow: number, portion: number) => ({
    dRow,
    leafId,
    categoria: 'Cash y Equivalentes',
    rubro: 'Cash',
    sub: 'Depósitos a Plazo, Fondos de Money Market',
    portion,
  });
  const cls: PositionClassification[] = [
    { nombre: 'A', peso: 60, leaves: [leaf('cash-depositos-mm', 89, 1)], unresolved: [] },
    { nombre: 'B', peso: 40, leaves: [], unresolved: ['mystery'] },
  ];

  it('attaches clasificacionTemplate + sinClasificar into each item metadata, preserving the rest', () => {
    const items = mapPositionsToItems([
      { n: 'A', a: 60, c: 'Cash', g: 'Perú', liq: 'Alta' } as never,
      { n: 'B', a: 40, c: 'Mixto', g: 'EEUU', liq: 'Media' } as never,
    ]);
    const out = mergeClasificacion(items, cls);
    const m0 = out[0].metadata as Record<string, unknown>;
    const m1 = out[1].metadata as Record<string, unknown>;
    expect((m0.clasificacionTemplate as unknown[]).length).toBe(1);
    expect((m0.clasificacionTemplate as Array<{ sub: string }>)[0].sub).toContain('Money Market');
    expect(m0.sinClasificar).toEqual([]);
    expect(m1.clasificacionTemplate).toEqual([]);
    expect(m1.sinClasificar).toEqual(['mystery']);
    // Existing metadata preserved; no amount value leaks (monto column stays null, no `a`).
    expect(m0.n).toBe('A');
    expect(m0.peso).toBe(60);
    expect(out[0].monto).toBeNull();
    expect(m0.a).toBeUndefined();
  });

  it('returns the items unchanged when lengths do not align (never corrupts)', () => {
    const items = mapPositionsToItems([{ n: 'A', a: 100, c: 'Cash', g: 'Perú', liq: 'Alta' } as never]);
    const out = mergeClasificacion(items, cls); // cls has 2, items 1
    expect(out).toBe(items);
  });
});

describe('guardarResultado', () => {
  it('attaches the result to the logged call', async () => {
    const deps = fakeDeps({ logInteraction: vi.fn(async () => '9') });
    const user = await recordToolCall(deps, extraWithAuth, 'consultar_canon', { consulta: 'x' });
    await guardarResultado(deps, user, { fichas: [] });
    expect(deps.saveInteractionResult).toHaveBeenCalledWith('9', { fichas: [] });
  });
  it('does nothing without a logged call and never throws', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const deps = fakeDeps({ saveInteractionResult: vi.fn(async () => { throw new Error('db down'); }) });
    await guardarResultado(deps, null, {});
    await guardarResultado(deps, { id: 'u' }, {});
    expect(deps.saveInteractionResult).not.toHaveBeenCalled();
    await expect(guardarResultado(deps, { id: 'u', interactionId: '1' }, {})).resolves.toBeUndefined();
    err.mockRestore();
  });
});
