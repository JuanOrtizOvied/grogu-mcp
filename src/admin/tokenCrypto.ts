import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Symmetric encryption for storing access tokens recoverably (so the admin can
 * copy a connector URL for any existing access). AES-256-GCM. The key is derived
 * from a Worker-held secret (TOKEN_ENC_KEY) — never stored in the DB — so a DB
 * dump alone cannot reveal tokens. Any decrypt failure returns null, never throws.
 *
 * Blob layout (base64): iv(12) | authTag(16) | ciphertext.
 */
const IV_LEN = 12;
const TAG_LEN = 16;

function deriveKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest(); // 32 bytes for AES-256
}

export function encryptToken(raw: string, secret: string): string {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const ct = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString('base64');
}

export function decryptToken(blobB64: string | null | undefined, secret: string): string | null {
  if (!blobB64) return null;
  try {
    const buf = Buffer.from(blobB64, 'base64');
    if (buf.length <= IV_LEN + TAG_LEN) return null;
    const iv = buf.subarray(0, IV_LEN);
    const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
    const ct = buf.subarray(IV_LEN + TAG_LEN);
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return null; // wrong key, tampered blob, or garbage input
  }
}
