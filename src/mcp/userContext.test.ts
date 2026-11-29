import { describe, it, expect, vi } from 'vitest';
import { mapPositionsToItems, authSub, recordToolCall, type PersistenceDeps } from './userContext.js';

function fakeDeps(over: Partial<PersistenceDeps> = {}): PersistenceDeps {
  return {
    upsertUser: vi.fn(async () => ({ id: 'user-1' })),
    logInteraction: vi.fn(async () => undefined),
    savePortfolio: vi.fn(async () => ({})),
    getPortfolio: vi.fn(async () => null),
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
