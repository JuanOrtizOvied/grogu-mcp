import { describe, it, expect, vi } from 'vitest';
import { issueApiToken, verifyApiToken, revokeApiToken, revokeTokensDeCuenta } from './apiTokens.js';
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

describe('revokeTokensDeCuenta', () => {
  it('revokes every active token of the account', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [] });
    await revokeTokensDeCuenta(e, 'c1');
    expect(e.mock.calls[0][0]).toMatch(/UPDATE api_tokens SET revoked_at = now\(\) WHERE cuenta_id = \$1 AND revoked_at IS NULL/);
    expect(e.mock.calls[0][1]).toEqual(['c1']);
  });
  it('is a no-op for a blank account id', async () => {
    const e = vi.fn().mockResolvedValue({ rows: [] });
    await revokeTokensDeCuenta(e, '  ');
    expect(e).not.toHaveBeenCalled();
  });
});
