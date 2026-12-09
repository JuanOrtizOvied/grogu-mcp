import { describe, it, expect } from 'vitest';
import type { QueryExecutor } from './pool.js';
import {
  registerAccessToken,
  getAccessToken,
  listAccessTokens,
  deactivateAccessToken,
} from './accessTokens.js';

/** In-memory fake of the grogu executor for the four access_tokens statements. */
function fakeDb() {
  const store = new Map<string, Record<string, unknown>>();
  const exec: QueryExecutor = async (sql, params = []) => {
    const s = sql.trim();
    if (s.startsWith('INSERT INTO access_tokens')) {
      const [subject, nombre, apellidos, email, empresa, notas, token_enc] = params as unknown[];
      store.set(String(subject), {
        subject,
        nombre,
        apellidos,
        email,
        empresa,
        notas,
        token_enc: token_enc ?? null,
        activo: true,
        created_at: '2026-01-01T00:00:00Z',
      });
      return { rows: [] };
    }
    if (s.startsWith('SELECT') && s.includes('WHERE subject')) {
      const r = store.get(String((params as unknown[])[0]));
      return { rows: r ? [r] : [] };
    }
    if (s.startsWith('SELECT')) {
      return { rows: [...store.values()] };
    }
    if (s.startsWith('UPDATE access_tokens SET activo')) {
      const r = store.get(String((params as unknown[])[0]));
      if (r) r.activo = false;
      return { rows: [] };
    }
    throw new Error('unexpected sql: ' + s);
  };
  return { exec, store };
}

const RAW = 'super-secret-token-value-abcdef'; // >= MIN_TOKEN_LENGTH
const IDENTITY = { nombre: 'Juan', apellidos: 'Pérez', email: 'juan@sabbi.io', empresa: 'SABBI' };

describe('accessTokens registry', () => {
  it('stores only the derived subject (hash), never the raw token', async () => {
    const { exec, store } = fakeDb();
    const subject = await registerAccessToken(exec, RAW, IDENTITY);
    expect(subject).toMatch(/^tok_[0-9a-f]{32}$/);
    expect(subject).not.toBe(RAW);
    // The raw token appears nowhere in what was stored.
    expect(JSON.stringify([...store.values()])).not.toContain(RAW);
  });

  it('round-trips identity on lookup', async () => {
    const { exec } = fakeDb();
    const subject = await registerAccessToken(exec, RAW, IDENTITY);
    const row = await getAccessToken(exec, subject);
    expect(row).toMatchObject({
      subject,
      nombre: 'Juan',
      apellidos: 'Pérez',
      email: 'juan@sabbi.io',
      empresa: 'SABBI',
      activo: true,
    });
  });

  it('stores and returns the encrypted token blob when provided', async () => {
    const { exec } = fakeDb();
    const subject = await registerAccessToken(exec, RAW, IDENTITY, 'ENCRYPTED_BLOB==');
    const row = await getAccessToken(exec, subject);
    expect(row?.token_enc).toBe('ENCRYPTED_BLOB==');
  });

  it('defaults token_enc to null when not provided', async () => {
    const { exec } = fakeDb();
    const subject = await registerAccessToken(exec, RAW, IDENTITY);
    const row = await getAccessToken(exec, subject);
    expect(row?.token_enc).toBeNull();
  });

  it('registers without an email (optional) and reads it back as empty', async () => {
    const { exec } = fakeDb();
    const subject = await registerAccessToken(exec, RAW, { nombre: 'Geraldo', apellidos: 'Arosemena Hague' });
    const row = await getAccessToken(exec, subject);
    expect(row).toMatchObject({ nombre: 'Geraldo', apellidos: 'Arosemena Hague', email: '', activo: true });
  });

  it('returns null for an unknown subject', async () => {
    const { exec } = fakeDb();
    expect(await getAccessToken(exec, 'tok_unknown')).toBeNull();
  });

  it('rejects an invalid (too short) token without storing anything', async () => {
    const { exec, store } = fakeDb();
    await expect(registerAccessToken(exec, 'short', IDENTITY)).rejects.toThrow();
    expect(store.size).toBe(0);
  });

  it('lists registered tokens', async () => {
    const { exec } = fakeDb();
    await registerAccessToken(exec, RAW, IDENTITY);
    await registerAccessToken(exec, 'another-long-enough-token-xyz123', {
      ...IDENTITY,
      nombre: 'Ana',
    });
    const all = await listAccessTokens(exec);
    expect(all).toHaveLength(2);
    expect(all.map((r) => r.nombre).sort()).toEqual(['Ana', 'Juan']);
  });

  it('deactivates a token', async () => {
    const { exec } = fakeDb();
    const subject = await registerAccessToken(exec, RAW, IDENTITY);
    await deactivateAccessToken(exec, subject);
    const row = await getAccessToken(exec, subject);
    expect(row?.activo).toBe(false);
  });
});
