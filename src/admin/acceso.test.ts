import { describe, it, expect, vi } from 'vitest';
import { adminLogin, adminSesion, crearAcceso, resetearAcceso, getAcceso, crearAdmin } from './acceso.js';

const cuentaAdmin = { id: 'a1', userId: null, username: 'root', email: null, passwordHash: 'H', rol: 'admin' as const, activo: true, createdAt: '' };
const cuentaInv = { id: 'c1', userId: 'u1', username: 'ana@x', email: 'ana@x', passwordHash: 'H', rol: 'inversionista' as const, activo: true, createdAt: '' };

const base = (over = {}) => ({
  getCuentaPorLogin: vi.fn(async () => null as any),
  getCuentaPorUserId: vi.fn(async () => null as any),
  crearCuenta: vi.fn(async () => 'nuevo'),
  setPassword: vi.fn(async () => undefined),
  reactivar: vi.fn(async () => undefined),
  desactivar: vi.fn(async () => undefined),
  listarAdmins: vi.fn(async () => []),
  verifyPassword: vi.fn(async () => true),
  hashPassword: vi.fn(async (p: string) => `hash(${p})`),
  upsertAdminGlobal: vi.fn(async () => undefined),
  issueSession: vi.fn(async () => 'SESS'),
  verifyApiToken: vi.fn(async () => ({ rol: 'admin', username: 'root' } as any)),
  generarPassword: vi.fn(() => 'GEN'),
  env: { adminUsername: 'root', adminPassword: 'envpass' },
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
  it('bootstraps the global admin from the env on first login', async () => {
    const d = base({ getCuentaPorLogin: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(cuentaAdmin) });
    expect(await adminLogin(d, 'root', 'envpass')).toBe('SESS');
    expect(d.upsertAdminGlobal).toHaveBeenCalledWith('root', 'hash(envpass)');
    expect(d.issueSession).toHaveBeenCalledWith('a1');
  });
  it('does not bootstrap when env creds do not match', async () => {
    const d = base();
    expect(await adminLogin(d, 'root', 'otra')).toBeNull();
    expect(d.upsertAdminGlobal).not.toHaveBeenCalled();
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
    expect(d.setPassword).toHaveBeenCalledWith('c1', 'hash(np)');
    expect(d.reactivar).toHaveBeenCalledWith('c1');
    expect(r).toEqual({ username: 'ana@x', password: 'np' });
  });
});

describe('resetearAcceso', () => {
  it('resets an existing account and is null when there is none', async () => {
    const d = base({ getCuentaPorUserId: vi.fn(async () => cuentaInv) });
    expect(await resetearAcceso(d, 'u1')).toEqual({ username: 'ana@x', password: 'GEN' });
    expect(d.setPassword).toHaveBeenCalledWith('c1', 'hash(GEN)');
    expect(await resetearAcceso(base(), 'u9')).toBeNull();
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
