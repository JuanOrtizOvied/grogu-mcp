import { describe, it, expect, vi } from 'vitest';
import { upsertUser, findUserBySub } from './users.js';

const user = {
  id: 'u-1',
  oauth_sub: 'auth0|abc',
  email: 'a@b.com',
  display_name: 'Ann',
  created_at: '2026-01-01',
  updated_at: '2026-01-01',
};
const fakeExec = (rows: unknown[]) => vi.fn().mockResolvedValue({ rows });

describe('upsertUser', () => {
  it('passes [sub, email, display_name] and returns the row', async () => {
    const exec = fakeExec([user]);
    const r = await upsertUser(exec, { oauth_sub: 'auth0|abc', email: 'a@b.com', display_name: 'Ann' });
    expect(r).toEqual(user);
    expect(exec.mock.calls[0][0]).toContain('ON CONFLICT (oauth_sub)');
    expect(exec.mock.calls[0][1]).toEqual(['auth0|abc', 'a@b.com', 'Ann']);
  });

  it('defaults missing email/display_name to null', async () => {
    const exec = fakeExec([user]);
    await upsertUser(exec, { oauth_sub: 'auth0|abc' });
    expect(exec.mock.calls[0][1]).toEqual(['auth0|abc', null, null]);
  });

  it('throws on empty oauth_sub', async () => {
    await expect(upsertUser(fakeExec([]), { oauth_sub: '  ' })).rejects.toThrow('oauth_sub es obligatorio');
  });
});

describe('findUserBySub', () => {
  it('returns the row when found', async () => {
    const exec = fakeExec([user]);
    expect(await findUserBySub(exec, 'auth0|abc')).toEqual(user);
    expect(exec.mock.calls[0][1]).toEqual(['auth0|abc']);
  });

  it('returns null when not found', async () => {
    expect(await findUserBySub(fakeExec([]), 'nope')).toBeNull();
  });
});
