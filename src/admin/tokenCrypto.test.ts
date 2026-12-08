import { describe, it, expect } from 'vitest';
import { encryptToken, decryptToken } from './tokenCrypto.js';

const KEY = 'a-strong-encryption-passphrase';
const RAW = '11111111-2222-3333-4444-555555555555-66666666';

describe('tokenCrypto', () => {
  it('round-trips a token through encrypt/decrypt', () => {
    const enc = encryptToken(RAW, KEY);
    expect(enc).not.toContain(RAW); // ciphertext does not leak the token
    expect(decryptToken(enc, KEY)).toBe(RAW);
  });

  it('produces a different ciphertext each time (random IV)', () => {
    expect(encryptToken(RAW, KEY)).not.toBe(encryptToken(RAW, KEY));
  });

  it('returns null when decrypting with the wrong key', () => {
    const enc = encryptToken(RAW, KEY);
    expect(decryptToken(enc, 'another-key')).toBeNull();
  });

  it('returns null on tampered/garbage ciphertext instead of throwing', () => {
    expect(decryptToken('not-valid-base64-$$$', KEY)).toBeNull();
    const enc = encryptToken(RAW, KEY);
    const tampered = enc.slice(0, -4) + 'AAAA';
    expect(decryptToken(tampered, KEY)).toBeNull();
  });
});
