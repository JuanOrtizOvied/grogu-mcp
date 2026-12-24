import { describe, it, expect, vi } from 'vitest';
import { adminLogin, adminSesion, crearAcceso, crearAccesosFaltantes, resetearAcceso, getAcceso, crearAdmin } from './acceso.js';

const cuentaAdmin = { id: 'a1', userId: null, username: 'root', email: null, passwordHash: 'H', rol: 'admin' as const, activo: true, createdAt: '' };
const cuentaInv = { id: 'c1', userId: 'u1', username: 'ana@x', email: 'ana@x', passwordHash: 'H', rol: 'inversionista' as const, activo: true, createdAt: '' };

const base = (over = {}) => ({
  getCuentaPorLogin: vi.fn(async () => null as any),
  getCuentaPorUserId: vi.fn(async () => null as any),
  crearCuenta: vi.fn(async () => 'nuevo'),
  restablecer: vi.fn(async () => undefined),
  desactivar: vi.fn(async () => undefined),
  listarAdmins: vi.fn(async () => []),
  verifyPassword: vi.fn(async () => true),
  hashPassword: vi.fn(async (p: string) => `hash(${p})`),
  issueSession: vi.fn(async () => 'SESS'),
  verifyApiToken: vi.fn(async () => ({ rol: 'admin', username: 'root' } as any)),
  generarPassword: vi.fn(() => 'GEN'),
  ...over,
});

describe('adminLogin', () => {
  it('issues a session for a valid admin account', async () => {
    const d = base({ getCuentaPorLogin: vi.fn(async () => cuentaAdmin) });
    expect(await adminLogin(d, 'root', 'pw')).toBe('SESS');
    expect(d.issueSession).toHaveBeenCalledWith('a1');
  });
  it('refuses an investor account even with the right password', async () => {
    const d = base({ getCuentaPorLogin: vi.fn(async () => cuentaInv) });
    expect(await adminLogin(d, 'ana@x', 'pw')).toBeNull();
    expect(d.issueSession).not.toHaveBeenCalled();
  });
  it('refuses a wrong password', async () => {
    const d = base({ getCuentaPorLogin: vi.fn(async () => cuentaAdmin), verifyPassword: vi.fn(async () => false) });
    expect(await adminLogin(d, 'root', 'bad')).toBeNull();
  });
  it('refuses an unknown account without issuing a token', async () => {
    const d = base();
    expect(await adminLogin(d, 'root', 'pw')).toBeNull();
    expect(d.issueSession).not.toHaveBeenCalled();
  });
  it('refuses blank credentials', async () => {
    const d = base({ getCuentaPorLogin: vi.fn(async () => cuentaAdmin) });
    expect(await adminLogin(d, '   ', 'pw')).toBeNull();
    expect(await adminLogin(d, 'root', '')).toBeNull();
    expect(d.getCuentaPorLogin).not.toHaveBeenCalled();
  });
});

describe('adminLogin rejection log', () => {
  const motivo = async (over: object) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await adminLogin(base(over), 'root', 'pw-secreta');
      return warn.mock.calls.map((c) => c.join(' ')).join('|');
    } finally {
      warn.mockRestore();
    }
  };

  it('says why, without the username or password', async () => {
    const casos = [
      await motivo({}),
      await motivo({ getCuentaPorLogin: vi.fn(async () => cuentaInv) }),
      await motivo({ getCuentaPorLogin: vi.fn(async () => cuentaAdmin), verifyPassword: vi.fn(async () => false) }),
    ];
    expect(casos).toEqual([
      'admin login rejected: no active account',
      'admin login rejected: the account is not an admin',
      'admin login rejected: the password does not verify',
    ]);
  });

  it('logs nothing on success', async () => {
    expect(await motivo({ getCuentaPorLogin: vi.fn(async () => cuentaAdmin) })).toBe('');
  });
});

describe('adminSesion', () => {
  it('accepts an admin token and rejects a non-admin or unknown one', async () => {
    expect(await adminSesion(base(), 'x')).toEqual({ username: 'root' });
    expect(await adminSesion(base({ verifyApiToken: vi.fn(async () => ({ rol: 'inversionista', username: 'a' } as any)) }), 'x')).toBeNull();
    expect(await adminSesion(base({ verifyApiToken: vi.fn(async () => null) }), 'x')).toBeNull();
  });
});

describe('crearAcceso', () => {
  it('creates a new investor account, generating a password when blank', async () => {
    const d = base();
    const r = await crearAcceso(d, 'u1', { username: 'ana@x' });
    expect(r).toEqual({ username: 'ana@x', password: 'GEN' });
    expect(d.crearCuenta).toHaveBeenCalledWith({ userId: 'u1', username: 'ana@x', email: 'ana@x', passwordHash: 'hash(GEN)', rol: 'inversionista' });
    // A brand-new account has nothing to reset.
    expect(d.restablecer).not.toHaveBeenCalled();
  });
  it('uses the given password and leaves email null for a non-email username', async () => {
    const d = base();
    await crearAcceso(d, 'u1', { username: 'ana', password: 'secreta' });
    expect(d.crearCuenta).toHaveBeenCalledWith({ userId: 'u1', username: 'ana', email: null, passwordHash: 'hash(secreta)', rol: 'inversionista' });
  });
  it('on an existing account, resets its password and reactivates it instead of duplicating', async () => {
    const d = base({ getCuentaPorUserId: vi.fn(async () => cuentaInv) });
    const r = await crearAcceso(d, 'u1', { password: 'np' });
    expect(d.crearCuenta).not.toHaveBeenCalled();
    expect(d.restablecer).toHaveBeenCalledWith('c1', 'hash(np)');
    expect(r).toEqual({ username: 'ana@x', password: 'np' });
  });
});

describe('resetearAcceso', () => {
  it('resets an existing account and is null when there is none', async () => {
    const d = base({ getCuentaPorUserId: vi.fn(async () => cuentaInv) });
    expect(await resetearAcceso(d, 'u1')).toEqual({ username: 'ana@x', password: 'GEN' });
    expect(d.restablecer).toHaveBeenCalledWith('c1', 'hash(GEN)');
    const none = base();
    expect(await resetearAcceso(none, 'u9')).toBeNull();
    expect(none.restablecer).not.toHaveBeenCalled();
  });
});

describe('getAcceso', () => {
  it('maps the account or null', async () => {
    expect(await getAcceso(base({ getCuentaPorUserId: vi.fn(async () => cuentaInv) }), 'u1')).toEqual({ username: 'ana@x', email: 'ana@x', activo: true });
    expect(await getAcceso(base(), 'u9')).toBeNull();
  });
});

describe('crearAdmin', () => {
  it('creates an admin account with a hashed password', async () => {
    const d = base();
    await crearAdmin(d, { username: 'nuevo', email: 'n@x', password: 'pw' });
    expect(d.crearCuenta).toHaveBeenCalledWith({ username: 'nuevo', email: 'n@x', passwordHash: 'hash(pw)', rol: 'admin' });
  });
});

describe('crearAccesosFaltantes (bulk)', () => {
  const lista = [
    { userId: 'u1', nombre: 'Ana', email: 'ana@x' },
    { userId: 'u2', nombre: 'Beto', email: 'beto@y' },
    { userId: 'u3', nombre: 'Sin Email', email: null },
  ];

  it('creates access only for investors without an account, with email as username', async () => {
    // u2 already has an account; u1 does not; u3 has no email.
    const getCuentaPorUserId = vi.fn(async (id: string) => (id === 'u2' ? cuentaInv : null) as any);
    const crearCuenta = vi.fn(async () => 'nuevo');
    const d = base({ getCuentaPorUserId, crearCuenta });
    const r = await crearAccesosFaltantes(d, lista);

    expect(r.creados).toEqual([{ userId: 'u1', nombre: 'Ana', username: 'ana@x', password: 'GEN' }]);
    expect(r.omitidos).toEqual([
      { userId: 'u2', nombre: 'Beto', motivo: 'ya tiene acceso' },
      { userId: 'u3', nombre: 'Sin Email', motivo: 'sin email para usar como usuario' },
    ]);
    // Only u1 was created; existing u2 was never touched.
    expect(crearCuenta).toHaveBeenCalledTimes(1);
    expect(crearCuenta).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', username: 'ana@x', rol: 'inversionista' }),
    );
  });

  it('reports a per-investor failure without aborting the rest', async () => {
    const crearCuenta = vi
      .fn()
      .mockRejectedValueOnce(new Error('usuario duplicado'))
      .mockResolvedValueOnce('nuevo');
    const d = base({ getCuentaPorUserId: vi.fn(async () => null as any), crearCuenta });
    const r = await crearAccesosFaltantes(d, [
      { userId: 'u1', nombre: 'Ana', email: 'ana@x' },
      { userId: 'u2', nombre: 'Beto', email: 'beto@y' },
    ]);
    expect(r.creados).toEqual([{ userId: 'u2', nombre: 'Beto', username: 'beto@y', password: 'GEN' }]);
    expect(r.omitidos).toEqual([{ userId: 'u1', nombre: 'Ana', motivo: 'error: usuario duplicado' }]);
  });

  it('is a no-op shape for an empty list', async () => {
    const r = await crearAccesosFaltantes(base(), []);
    expect(r).toEqual({ creados: [], omitidos: [] });
  });
});
