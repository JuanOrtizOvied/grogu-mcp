import { describe, it, expect, vi } from 'vitest';
import { registrarFalloLogin, estadoIntentosLogin, limpiarIntentosLogin } from './intentosLogin.js';

describe('registrarFalloLogin', () => {
  it('upserts with a window-aware reset and returns the state after recording', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [{ intentos: 3, ventana_inicio: '2027-01-01T12:00:00.000Z' }] });
    const r = await registrarFalloLogin(e, '1.2.3.4|ana', 900000);
    const sql = e.mock.calls[0][0] as string;
    expect(sql).toMatch(/INSERT INTO intentos_login/);
    expect(sql).toMatch(/ON CONFLICT \(clave\) DO UPDATE/);
    // Resets the counter when the stored window is older than ventanaMs.
    expect(sql).toMatch(/intentos_login\.ventana_inicio < now\(\) - \(interval '1 millisecond' \* \$2\)/);
    expect(e.mock.calls[0][1]).toEqual(['1.2.3.4|ana', 900000]);
    expect(r).toEqual({ intentos: 3, ventanaInicio: '2027-01-01T12:00:00.000Z' });
  });
});

describe('estadoIntentosLogin', () => {
  it('reads the row and normalizes the timestamp, or null when absent', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [{ intentos: 2, ventana_inicio: new Date('2027-01-01T12:00:00.000Z') }] });
    expect(await estadoIntentosLogin(e, 'k')).toEqual({ intentos: 2, ventanaInicio: '2027-01-01T12:00:00.000Z' });
    expect(e.mock.calls[0][0]).toMatch(/SELECT intentos, ventana_inicio FROM intentos_login WHERE clave = \$1/);

    const empty = vi.fn().mockResolvedValue({ rows: [] });
    expect(await estadoIntentosLogin(empty, 'k')).toBeNull();
  });

  it('is null for a blank key without touching the db', async () => {
    const e = vi.fn();
    expect(await estadoIntentosLogin(e, '  ')).toBeNull();
    expect(e).not.toHaveBeenCalled();
  });
});

describe('limpiarIntentosLogin', () => {
  it('deletes the key', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [] });
    await limpiarIntentosLogin(e, 'k');
    expect(e.mock.calls[0][0]).toMatch(/DELETE FROM intentos_login WHERE clave = \$1/);
    expect(e.mock.calls[0][1]).toEqual(['k']);
  });
  it('is a no-op for a blank key', async () => {
    const e = vi.fn();
    await limpiarIntentosLogin(e, '');
    expect(e).not.toHaveBeenCalled();
  });
});
