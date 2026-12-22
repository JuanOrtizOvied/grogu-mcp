import { describe, it, expect } from 'vitest';
import { generarTokenApi, hashTokenApi } from './apiToken.js';

describe('api token', () => {
  it('generates a long, url-safe, unguessable token', () => {
    const t = generarTokenApi();
    expect(t).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(generarTokenApi()).not.toBe(t);
  });
  it('hashes deterministically to hex, and the hash is not the token', () => {
    const t = generarTokenApi();
    expect(hashTokenApi(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashTokenApi(t)).toBe(hashTokenApi(t));
    expect(hashTokenApi(t)).not.toContain(t);
    expect(hashTokenApi('a')).not.toBe(hashTokenApi('b'));
  });
})
