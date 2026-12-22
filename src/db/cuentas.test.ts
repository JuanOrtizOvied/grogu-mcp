import { describe, it, expect, vi } from 'vitest';
import {
  crearCuenta,
  getCuentaPorLogin,
  getCuentaPorId,
  getCuentaPorUserId,
  setPassword,
  desactivarCuenta,
  reactivarCuenta,
  listarAdmins,
  upsertAdminGlobal,
} from './cuentas.js';

const row = {
  id: 'c1', user_id: 'u1', username: 'ana', email: 'ana@x', password_hash: 'pbkdf2$1$a$b',
  rol: 'inversionista', activo: true, created_at: '2026-12-22',
};
const exec = (rows: unknown[] = []) => vi.fn().mockResolvedValue({ rows });

describe('crearCuenta', () => {
  it('inserts the account and returns its id', async () => {
    const e = exec([{ id: 'c1' }]);
    const id = await crearCuenta(e, { userId: 'u1', username: 'Ana', email: 'ana@x', passwordHash: 'h', rol: 'inversionista' });
    expect(id).toBe('c1');
    expect(e.mock.calls[0][0]).toContain('INSERT INTO cuentas');
    expect(e.mock.calls[0][1]).toEqual(['u1', 'Ana', 'ana@x', 'h', 'inversionista']);
  });
  it('admin account has no user_id, and email is optional', async () => {
    const e = exec([{ id: 'c2' }]);
    await crearCuenta(e, { username: 'root', passwordHash: 'h', rol: 'admin' });
    expect(e.mock.calls[0][1]).toEqual([null, 'root', null, 'h', 'admin']);
  });
  it('rejects a blank username or an unknown role', async () => {
    await expect(crearCuenta(exec(), { username: ' ', passwordHash: 'h', rol: 'admin' })).rejects.toThrow(/usuario/i);
    await expect(crearCuenta(exec(), { username: 'x', passwordHash: 'h', rol: 'otro' as never })).rejects.toThrow(/rol/i);
  });
});

describe('getCuentaPorLogin', () => {
  it('matches username OR email, only active, preferring username, case-insensitive', async () => {
    const e = exec([row]);
    const c = await getCuentaPorLogin(e, 'ANA@X');
    expect(c).toMatchObject({ id: 'c1', userId: 'u1', rol: 'inversionista', passwordHash: 'pbkdf2$1$a$b' });
    const sql = e.mock.calls[0][0];
    expect(sql).toMatch(/activo/);
    expect(sql).toMatch(/lower\(username\) = lower\(\$1\)/);
    expect(sql).toMatch(/lower\(email\) = lower\(\$1\)/);
    expect(sql).toMatch(/ORDER BY/i);
    expect(e.mock.calls[0][1]).toEqual(['ANA@X']);
  });
  it('is null when nothing matches', async () => {
    expect(await getCuentaPorLogin(exec([]), 'nadie')).toBeNull();
  });
});

describe('reads and mutations', () => {
  it('getCuentaPorId / getCuentaPorUserId map the row', async () => {
    expect(await getCuentaPorId(exec([row]), 'c1')).toMatchObject({ id: 'c1', username: 'ana' });
    expect(await getCuentaPorUserId(exec([row]), 'u1')).toMatchObject({ userId: 'u1' });
    expect(await getCuentaPorUserId(exec([]), 'u9')).toBeNull();
  });
  it('setPassword updates only the hash of one account', async () => {
    const e = exec();
    await setPassword(e, 'c1', 'nuevo');
    expect(e.mock.calls[0][0]).toMatch(/UPDATE cuentas SET password_hash = \$2.*WHERE id = \$1/s);
    expect(e.mock.calls[0][1]).toEqual(['c1', 'nuevo']);
  });
  it('desactivarCuenta flips activo, never deletes; reactivarCuenta flips it back', async () => {
    const e = exec();
    await desactivarCuenta(e, 'c1');
    expect(e.mock.calls[0][0]).toMatch(/UPDATE cuentas SET activo = false/);
    expect(e.mock.calls[0][0]).not.toMatch(/delete/i);
    const e2 = exec();
    await reactivarCuenta(e2, 'c1');
    expect(e2.mock.calls[0][0]).toMatch(/UPDATE cuentas SET activo = true/);
  });
  it('listarAdmins returns only admin rows', async () => {
    const e = exec([{ ...row, rol: 'admin', user_id: null }]);
    const admins = await listarAdmins(e);
    expect(admins[0].rol).toBe('admin');
    expect(e.mock.calls[0][0]).toMatch(/rol = 'admin'/);
  });
});

describe('upsertAdminGlobal', () => {
  it('creates or refreshes the env-seeded global admin, keeping it active', async () => {
    const e = exec();
    await upsertAdminGlobal(e, 'root', 'h');
    const sql = e.mock.calls[0][0];
    expect(sql).toMatch(/INSERT INTO cuentas/);
    expect(sql).toMatch(/ON CONFLICT .*DO UPDATE/s);
    expect(sql).toMatch(/password_hash = EXCLUDED.password_hash/);
    expect(sql).toMatch(/activo = true/);
    expect(e.mock.calls[0][1]).toEqual(['root', 'h']);
  });
});
