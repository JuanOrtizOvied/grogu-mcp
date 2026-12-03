import { describe, it, expect, vi } from 'vitest';
import {
  mapPositionsToItems,
  itemsToPosiciones,
  authSub,
  recordToolCall,
  type PersistenceDeps,
} from './userContext.js';

function fakeDeps(over: Partial<PersistenceDeps> = {}): PersistenceDeps {
  return {
    upsertUser: vi.fn(async () => ({ id: 'user-1' })),
    logInteraction: vi.fn(async () => undefined),
    savePortfolio: vi.fn(async () => ({})),
    getPortfolio: vi.fn(async () => null),
    saveManifesto: vi.fn(async () => ({ manifestoId: 'm1', version: 1 })),
    getManifesto: vi.fn(async () => null),
    listManifestoVersions: vi.fn(async () => []),
    getManifestoVersion: vi.fn(async () => null),
    restoreManifesto: vi.fn(async () => ({ version: 1 })),
    getInterview: vi.fn(async () => null),
    recordInterviewAnswer: vi.fn(async () => ({ answers: [], cursor: 0, updatedAt: 't' })),
    resetInterview: vi.fn(async () => undefined),
    ...over,
  };
}

const extraWithAuth = { authInfo: { clientId: 'auth0|abc', token: 't', scopes: [], extra: { email: 'a@b.co' } } };

describe('mapPositionsToItems', () => {
  it('maps positions to portfolio items', () => {
    const p = { n: 'NVIDIA', c: 'Renta variable', a: 600, g: 'EEUU', liq: 'Baja', cust: 'IBKR' };
    const p2 = { n: 'Bono', c: 'Renta fija', a: 400, g: 'Perú', liq: 'Media' };
    const items = mapPositionsToItems([p, p2] as never);
    expect(items[0]).toEqual({ producto: 'NVIDIA', ticker_isin: null, monto: 600, moneda: 'USD', custodio: 'IBKR', metadata: p });
    expect(items[1].custodio).toBeNull();
  });
});

describe('itemsToPosiciones', () => {
  const full = { n: 'NVIDIA', c: 'Renta variable', a: 600, g: 'EEUU', liq: 'Baja', cust: 'IBKR', ret: [0.1, 0.12] };

  it('rebuilds full positions from each item metadata', () => {
    const items = [{ producto: 'NVIDIA', monto: 600, custodio: 'IBKR', metadata: full }];
    expect(itemsToPosiciones(items as never)).toEqual([full]);
  });

  it('skips items whose metadata lacks dashboard-required fields', () => {
    const items = [
      { producto: 'A', monto: 1, custodio: null, metadata: { n: 'A', a: 1 } }, // missing c/g/liq
      { producto: 'B', monto: 2, custodio: null, metadata: null }, // no metadata (legacy)
      { producto: 'C', monto: 3, custodio: null, metadata: full }, // valid
    ];
    expect(itemsToPosiciones(items as never)).toEqual([full]);
  });

  it('rejects an invalid liquidity value', () => {
    const bad = { n: 'X', c: 'RV', a: 1, g: 'EEUU', liq: 'Altísima' };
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
  it('swallows persistence failures', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const deps = fakeDeps({ upsertUser: vi.fn(async () => { throw new Error('db down'); }) });
    await expect(recordToolCall(deps, extraWithAuth, 't', {})).resolves.toBeNull();
    err.mockRestore();
  });
});
