import { describe, it, expect, vi } from 'vitest';
import { issueApiToken, verifyApiToken, revokeApiToken, rotarRefreshToken } from './apiTokens.js';
import { hashTokenApi } from '../auth/apiToken.js';

describe('issueApiToken', () => {
  it('stores only the hash and returns the raw token once', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [{ id: 't1' }] });
    const { raw, expiresAt } = await issueApiToken(e, 'c1', { ttlMs: 1000, proposito: 'api' });
    expect(raw).toMatch(/[A-Za-z0-9_-]{40,}/);
    expect(e.mock.calls[0][0]).toContain('INSERT INTO api_tokens');
    const [cuentaId, hash, proposito] = e.mock.calls[0][1] as string[];
    expect(cuentaId).toBe('c1');
    expect(hash).toBe(hashTokenApi(raw));
    expect(hash).not.toBe(raw);
    expect(proposito).toBe('api');
    expect(new Date(expiresAt as string).getTime()).toBeGreaterThan(Date.now());
  });
  it('a session token can be set to never expire', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [{ id: 't1' }] });
    const { expiresAt } = await issueApiToken(e, 'c1', { ttlMs: null, proposito: 'sesion' });
    expect(expiresAt).toBeNull();
    expect((e.mock.calls[0][1] as unknown[])[3]).toBeNull();
  });
});

describe('verifyApiToken', () => {
  it('looks up by hash and rejects revoked, expired or inactive, then maps the account', async () => {
    const e = vi.fn().mockResolvedValue({
      rows: [{ id: 't1', cuenta_id: 'c1', proposito: 'api', rol: 'inversionista', user_id: 'u1', username: 'ana' }],
    });
    const raw = 'abc';
    const r = await verifyApiToken(e, raw);
    expect(r).toEqual({ tokenId: 't1', cuentaId: 'c1', proposito: 'api', rol: 'inversionista', userId: 'u1', username: 'ana' });
    const sql = e.mock.calls[0][0];
    expect(e.mock.calls[0][1]).toEqual([hashTokenApi(raw)]);
    expect(sql).toMatch(/revoked_at IS NULL/);
    expect(sql).toMatch(/expires_at IS NULL OR .*expires_at > now\(\)/);
    expect(sql).toMatch(/c\.activo/);
    // last_used_at is refreshed best-effort
    expect(e.mock.calls[1][0]).toMatch(/UPDATE api_tokens SET last_used_at = now\(\) WHERE id = \$1/);
    expect(e.mock.calls[1][1]).toEqual(['t1']);
  });
  it('is null for an unknown/blank token and never touches last_used_at', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [] });
    expect(await verifyApiToken(e, 'nope')).toBeNull();
    expect(await verifyApiToken(e, '')).toBeNull();
    expect(e.mock.calls.length).toBe(1); // only the lookup for 'nope'; blank short-circuits
  });
  it('a failure refreshing last_used_at does not break verification', async () => {
    const e = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 't1', cuenta_id: 'c1', proposito: 'api', rol: 'admin', user_id: null, username: 'root' }] })
      .mockRejectedValueOnce(new Error('db'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await verifyApiToken(e, 'x')).toMatchObject({ rol: 'admin', userId: null });
    err.mockRestore();
  });
});

describe('revokeApiToken', () => {
  it('sets revoked_at by hash', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [] });
    await revokeApiToken(e, 'raw');
    expect(e.mock.calls[0][0]).toMatch(/UPDATE api_tokens SET revoked_at = now\(\) WHERE token_hash = \$1 AND revoked_at IS NULL/);
    expect(e.mock.calls[0][1]).toEqual([hashTokenApi('raw')]);
  });
});

describe('rotarRefreshToken', () => {
  it('revokes the used token and issues the new pair in ONE statement, storing only hashes', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [{ emitidos: 2 }] });
    const r = await rotarRefreshToken(e, 'viejo');
    expect(e).toHaveBeenCalledTimes(1);
    const [sql, params] = e.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/UPDATE api_tokens[\s\S]*INSERT INTO api_tokens/);
    expect(sql).toMatch(/proposito = 'refresh'/);
    expect(sql).toMatch(/revoked_at IS NULL/);
    expect(sql).toMatch(/c\.activo/);
    expect(params[0]).toBe(hashTokenApi('viejo'));
    expect(params).toContain(hashTokenApi(r!.access.raw));
    expect(params).toContain(hashTokenApi(r!.refresh.raw));
    expect(params).not.toContain(r!.access.raw);
    const horas = (iso: string | null) => (new Date(iso as string).getTime() - Date.now()) / 3_600_000;
    expect(horas(r!.access.expiresAt)).toBeCloseTo(1, 1);
    expect(horas(r!.refresh.expiresAt)).toBeCloseTo(720, 1);
  });
  it('is null when nothing was rotated (unknown, used, expired, not a refresh) or the token is blank', async () => {
    expect(await rotarRefreshToken(vi.fn().mockResolvedValue({ rows: [{ emitidos: 0 }] }), 'x')).toBeNull();
    const e = vi.fn();
    expect(await rotarRefreshToken(e, ' ')).toBeNull();
    expect(e).not.toHaveBeenCalled();
  });
});
