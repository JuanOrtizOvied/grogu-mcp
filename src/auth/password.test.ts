import { describe, it, expect, vi } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';

describe('password hashing (PBKDF2 / WebCrypto)', () => {
  it('hashes to a self-describing string, never the plaintext', async () => {
    const h = await hashPassword('Correct horse 123');
    expect(h).toMatch(/^pbkdf2\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(h).not.toContain('Correct horse 123');
  });

  it('uses a random salt, so the same password hashes differently', async () => {
    expect(await hashPassword('misma')).not.toBe(await hashPassword('misma'));
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const h = await hashPassword('clave-secreta');
    expect(await verifyPassword('clave-secreta', h)).toBe(true);
    expect(await verifyPassword('clave-secretA', h)).toBe(false);
    expect(await verifyPassword('', h)).toBe(false);
  });

  it('never throws on a malformed stored hash, just returns false', async () => {
    for (const bad of ['', 'x', 'pbkdf2$abc', 'pbkdf2$1000$$', 'md5$1$a$b']) {
      expect(await verifyPassword('x', bad)).toBe(false);
    }
  });

  it('logs an unusable stored hash, which no password can ever match, without printing it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const derivar = vi.spyOn(globalThis.crypto.subtle, 'deriveBits');
    try {
      const h = await hashPassword('p');
      await verifyPassword('otra', h);
      expect(error).not.toHaveBeenCalled();

      await verifyPassword('p', '00000$c2FsdA==$aGFzaA==');
      expect(error).toHaveBeenLastCalledWith('stored password hash is unreadable: expected pbkdf2$<iterations>$<salt>$<hash>');

      derivar.mockRejectedValueOnce(new Error('iteration counts above 100000 are not supported'));
      expect(await verifyPassword('p', h)).toBe(false);
      expect(error).toHaveBeenLastCalledWith('password check failed:', 'iteration counts above 100000 are not supported');
    } finally {
      error.mockRestore();
      derivar.mockRestore();
    }
  });

  it('rejects an empty password at hash time', async () => {
    await expect(hashPassword('')).rejects.toThrow();
  });

  it('reads the iteration count from the stored hash', async () => {
    const h = await hashPassword('p');
    expect(Number(h.split('$')[1])).toBeGreaterThanOrEqual(1);
  });

  // Regression: Cloudflare Workers' WebCrypto caps PBKDF2 at 100 000 iterations;
  // more throws NotSupportedError in production (Node does not enforce the cap).
  it('stays within the Cloudflare Workers PBKDF2 iteration cap (<= 100 000)', async () => {
    const h = await hashPassword('p');
    expect(Number(h.split('$')[1])).toBeLessThanOrEqual(100000);
  });
});
