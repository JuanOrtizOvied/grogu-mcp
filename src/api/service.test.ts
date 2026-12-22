import { describe, it, expect, vi } from 'vitest';
import { loginService, portafolioService } from './service.js';

const cuenta = { id: 'c1', userId: 'u1', username: 'ana', email: 'ana@x', passwordHash: 'H', rol: 'inversionista' as const, activo: true, createdAt: '' };

describe('loginService', () => {
  const deps = (over = {}) => ({
    getCuentaPorLogin: vi.fn(async () => cuenta),
    verifyPassword: vi.fn(async () => true),
    issueApiToken: vi.fn(async () => ({ raw: 'TKN', expiresAt: '2027-01-01T00:00:00.000Z' })),
    ...over,
  });
  it('returns a token for the right credentials', async () => {
    const d = deps();
    expect(await loginService(d, 'ana', 'secreta')).toEqual({ token: 'TKN', expiresAt: '2027-01-01T00:00:00.000Z' });
    expect(d.verifyPassword).toHaveBeenCalledWith('secreta', 'H');
    expect(d.issueApiToken).toHaveBeenCalledWith('c1');
  });
  it('is null for an unknown account or a wrong password, without issuing a token', async () => {
    const noUser = deps({ getCuentaPorLogin: vi.fn(async () => null) });
    expect(await loginService(noUser, 'x', 'y')).toBeNull();
    expect(noUser.issueApiToken).not.toHaveBeenCalled();
    const badPass = deps({ verifyPassword: vi.fn(async () => false) });
    expect(await loginService(badPass, 'ana', 'mala')).toBeNull();
    expect(badPass.issueApiToken).not.toHaveBeenCalled();
  });
  it('is null when identifier or password is blank, without hitting the db', async () => {
    const d = deps();
    expect(await loginService(d, '', 'y')).toBeNull();
    expect(await loginService(d, 'ana', '')).toBeNull();
    expect(d.getCuentaPorLogin).not.toHaveBeenCalled();
  });
});

describe('portafolioService', () => {
  const ident = { tokenId: 't', cuentaId: 'c1', proposito: 'api' as const, rol: 'inversionista' as const, userId: 'u1', username: 'ana' };
  const portfolio = {
    items: [
      { producto: 'A', metadata: { n: 'A', c: 'Renta variable', g: 'EEUU', liq: 'Alta', t: 'IA', peso: 60 } },
      { producto: 'B', metadata: { n: 'B', c: 'Renta fija', g: 'Perú', liq: 'Media', peso: 40 } },
    ],
    completo: true,
    version: 3,
  };
  const deps = (over = {}) => ({
    verifyApiToken: vi.fn(async () => ident),
    getPortfolio: vi.fn(async () => portfolio),
    ...over,
  });

  it('returns the authenticated investor portfolio as weights, never amounts', async () => {
    const d = deps();
    const r = await portafolioService(d, 'TKN');
    expect(d.verifyApiToken).toHaveBeenCalledWith('TKN');
    expect(d.getPortfolio).toHaveBeenCalledWith('u1');
    expect(r.status).toBe(200);
    const body = r.body as any;
    expect(body.portafolio.completo).toBe(true);
    expect(body.portafolio.version).toBe(3);
    expect(body.portafolio.posiciones).toEqual([
      { nombre: 'A', peso_pct: 60, clase: 'Renta variable', geografia: 'EEUU', liquidez: 'Alta', tema: 'IA' },
      { nombre: 'B', peso_pct: 40, clase: 'Renta fija', geografia: 'Perú', liquidez: 'Media', tema: null },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/monto|"a":/);
  });

  it('401 for a missing, invalid or expired token', async () => {
    expect((await portafolioService(deps(), '')).status).toBe(401);
    const bad = deps({ verifyApiToken: vi.fn(async () => null) });
    expect((await portafolioService(bad, 'x')).status).toBe(401);
    expect(bad.getPortfolio).not.toHaveBeenCalled();
  });

  it('403 for an admin token: it has no investor portfolio', async () => {
    const admin = deps({ verifyApiToken: vi.fn(async () => ({ ...ident, rol: 'admin' as const, userId: null })) });
    const r = await portafolioService(admin, 'A');
    expect(r.status).toBe(403);
    expect(admin.getPortfolio).not.toHaveBeenCalled();
  });

  it('200 with a null portafolio when the investor has none', async () => {
    const r = await portafolioService(deps({ getPortfolio: vi.fn(async () => null) }), 'TKN');
    expect(r.status).toBe(200);
    expect((r.body as any).portafolio).toBeNull();
  });
});
