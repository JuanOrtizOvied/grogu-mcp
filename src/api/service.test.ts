import { describe, it, expect, vi } from 'vitest';
import { loginService, portafolioService, manifiestoService, refreshService, logoutService } from './service.js';

const cuenta = { id: 'c1', userId: 'u1', username: 'ana', email: 'ana@x', passwordHash: 'H', rol: 'inversionista' as const, activo: true, createdAt: '' };

// Mint distinguishable tokens per purpose so tests can assert the access/refresh split.
const mintByProposito = () =>
  vi.fn(async (_id: string, proposito: string) =>
    proposito === 'refresh'
      ? { raw: 'REF', expiresAt: 'R-EXP' }
      : { raw: 'ACC', expiresAt: 'A-EXP' },
  );

describe('loginService', () => {
  const deps = (over = {}) => ({
    getCuentaPorLogin: vi.fn(async () => cuenta),
    verifyPassword: vi.fn(async () => true),
    issueApiToken: mintByProposito(),
    ...over,
  });
  it('returns an access + refresh pair for the right credentials', async () => {
    const d = deps();
    expect(await loginService(d, 'ana', 'secreta')).toEqual({
      token: 'ACC',
      expiresAt: 'A-EXP',
      refreshToken: 'REF',
      refreshExpiresAt: 'R-EXP',
    });
    expect(d.verifyPassword).toHaveBeenCalledWith('secreta', 'H');
    expect(d.issueApiToken).toHaveBeenCalledWith('c1', 'api');
    expect(d.issueApiToken).toHaveBeenCalledWith('c1', 'refresh');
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

  it('also lays the portfolio out in the Excel template sections and lines, with their weights', async () => {
    const clasificado = {
      ...portfolio,
      items: [
        { producto: 'A', metadata: { n: 'A', c: 'Renta variable', g: 'EEUU', liq: 'Alta', peso: 60, clasificacionTemplate: [{ leafId: 'pub-rv-us-large', portion: 1 }] } },
        { producto: 'B', metadata: { n: 'B', c: 'Renta fija', g: 'Perú', liq: 'Media', peso: 40 } },
      ],
    };
    const r = await portafolioService(deps({ getPortfolio: vi.fn(async () => clasificado) }), 'TKN');
    const p = (r.body as any).portafolio;
    const bolsa = p.categorias.find((c: any) => c.numero === '04');
    expect(bolsa.nombre).toBe('Acciones y bonos en bolsa');
    expect(bolsa.peso_pct).toBe(60);
    expect(bolsa.subcategorias[0]).toEqual({ id: 'pub-rv-us-large', nombre: 'US Large Cap', grupo: 'Renta Variable Mercados Publicos', peso_pct: 60 });
    expect(p.categorias).toHaveLength(6);
    expect(p.sin_clasificar_pct).toBe(40);
    expect(p.posiciones).toHaveLength(2);
    expect(JSON.stringify(r.body)).not.toMatch(/clasificacionTemplate|sinClasificar|monto/);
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

  it('401 when a refresh token is used as an access token', async () => {
    const asRefresh = deps({ verifyApiToken: vi.fn(async () => ({ ...ident, proposito: 'refresh' as const })) });
    const r = await portafolioService(asRefresh, 'REF');
    expect(r.status).toBe(401);
    expect(asRefresh.getPortfolio).not.toHaveBeenCalled();
  });
});

describe('manifiestoService', () => {
  const ident = { tokenId: 't', cuentaId: 'c1', proposito: 'api' as const, rol: 'inversionista' as const, userId: 'u1', username: 'ana' };
  const snapshot = {
    titulo: 'Mi Filosofía de Inversión',
    secciones: {
      filosofia: 'Invierto a largo plazo.',
      digo_vs_tengo: 'Digo pasivo, tengo activo.',
      me_formo: 'Leo cartas anuales.',
      principios: 'Diversificar.',
      puntos_ciegos: 'Sesgo local.',
    },
    version: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    portfolioVersion: 5,
  };
  const deps = (over = {}) => ({
    verifyApiToken: vi.fn(async () => ident),
    getLatestManifesto: vi.fn(async () => snapshot),
    ...over,
  });

  it('returns the authenticated investor manifesto with its sections and traceability', async () => {
    const d = deps();
    const r = await manifiestoService(d, 'TKN');
    expect(d.verifyApiToken).toHaveBeenCalledWith('TKN');
    expect(d.getLatestManifesto).toHaveBeenCalledWith('u1');
    expect(r.status).toBe(200);
    const body = r.body as any;
    expect(body.inversionista.id).toBe('u1');
    expect(body.manifiesto.version).toBe(2);
    expect(body.manifiesto.titulo).toBe('Mi Filosofía de Inversión');
    expect(body.manifiesto.creado_en).toBe('2026-01-01T00:00:00.000Z');
    expect(body.manifiesto.version_portafolio).toBe(5);
    expect(body.manifiesto.secciones).toEqual(snapshot.secciones);
  });

  it('omits version_portafolio when the snapshot has none', async () => {
    const { portfolioVersion: _omit, ...sinPortafolio } = snapshot;
    const r = await manifiestoService(deps({ getLatestManifesto: vi.fn(async () => sinPortafolio) }), 'TKN');
    expect((r.body as any).manifiesto.version_portafolio).toBeUndefined();
  });

  it('200 with a null manifiesto when the investor has none', async () => {
    const r = await manifiestoService(deps({ getLatestManifesto: vi.fn(async () => null) }), 'TKN');
    expect(r.status).toBe(200);
    expect((r.body as any).manifiesto).toBeNull();
    expect((r.body as any).inversionista.id).toBe('u1');
  });

  it('401 for a missing, invalid or expired token', async () => {
    expect((await manifiestoService(deps(), '')).status).toBe(401);
    const bad = deps({ verifyApiToken: vi.fn(async () => null) });
    expect((await manifiestoService(bad, 'x')).status).toBe(401);
    expect(bad.getLatestManifesto).not.toHaveBeenCalled();
  });

  it('401 when a refresh token is used as an access token', async () => {
    const asRefresh = deps({ verifyApiToken: vi.fn(async () => ({ ...ident, proposito: 'refresh' as const })) });
    const r = await manifiestoService(asRefresh, 'REF');
    expect(r.status).toBe(401);
    expect(asRefresh.getLatestManifesto).not.toHaveBeenCalled();
  });

  it('403 for an admin token: it has no investor manifesto', async () => {
    const admin = deps({ verifyApiToken: vi.fn(async () => ({ ...ident, rol: 'admin' as const, userId: null })) });
    const r = await manifiestoService(admin, 'A');
    expect(r.status).toBe(403);
    expect(admin.getLatestManifesto).not.toHaveBeenCalled();
  });
});

describe('refreshService', () => {
  const par = { access: { raw: 'ACC', expiresAt: 'A-EXP' }, refresh: { raw: 'REF', expiresAt: 'R-EXP' } };

  it('returns the fresh pair of the rotated token', async () => {
    const rotarRefresh = vi.fn(async () => par);
    const r = await refreshService({ rotarRefresh }, 'OLD-REF');
    expect(rotarRefresh).toHaveBeenCalledWith('OLD-REF');
    expect(r).toEqual({
      status: 200,
      body: { token: 'ACC', token_type: 'Bearer', expira_en: 'A-EXP', refresh_token: 'REF', refresh_expira_en: 'R-EXP' },
    });
  });

  it('401 when the token cannot be rotated', async () => {
    expect((await refreshService({ rotarRefresh: async () => null }, 'x')).status).toBe(401);
  });
});

describe('logoutService', () => {
  it('revokes both the refresh and the access token and returns 204', async () => {
    const revokeApiToken = vi.fn(async () => {});
    const r = await logoutService({ revokeApiToken }, { refreshToken: 'REF', accessToken: 'ACC' });
    expect(r.status).toBe(204);
    expect(r.body).toBeNull();
    expect(revokeApiToken).toHaveBeenCalledWith('REF');
    expect(revokeApiToken).toHaveBeenCalledWith('ACC');
    expect(revokeApiToken).toHaveBeenCalledTimes(2);
  });

  it('is a no-op 204 when no tokens are given (never reveals existence)', async () => {
    const revokeApiToken = vi.fn(async () => {});
    const r = await logoutService({ revokeApiToken }, { refreshToken: '', accessToken: '  ' });
    expect(r.status).toBe(204);
    expect(revokeApiToken).not.toHaveBeenCalled();
  });

  it('tries every token and reports 503 when one could not be revoked, instead of claiming success', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const revokeApiToken = vi.fn(async (t: string) => {
      if (t === 'REF') throw new Error('db down');
    });
    const r = await logoutService({ revokeApiToken }, { refreshToken: 'REF', accessToken: 'ACC' });
    expect(r.status).toBe(503);
    expect(revokeApiToken).toHaveBeenCalledTimes(2);
    err.mockRestore();
  });

  it('revokes only what is present', async () => {
    const revokeApiToken = vi.fn(async () => {});
    await logoutService({ revokeApiToken }, { refreshToken: 'REF' });
    expect(revokeApiToken).toHaveBeenCalledTimes(1);
    expect(revokeApiToken).toHaveBeenCalledWith('REF');
  });
});
