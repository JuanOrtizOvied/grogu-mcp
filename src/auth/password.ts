import { randomBytes, timingSafeEqual } from 'node:crypto';

// ---------------------------------------------------------------------------
// Password hashing for account credentials.
//
// The MCP runs on Cloudflare Workers, where native bcrypt/argon2 do NOT run, so
// we use PBKDF2-HMAC-SHA256 through WebCrypto (available both in Workers and in
// Node 18+). A random per-password salt and a high iteration count make a stolen
// hash expensive to attack. We store ONLY the derived hash, never the plaintext.
//
// Stored format (self-describing, so the cost can grow later without breaking old
// hashes): `pbkdf2$<iterations>$<salt b64>$<hash b64>`.
//
// IMPORTANT: Cloudflare Workers' WebCrypto caps PBKDF2 at 100 000 iterations by
// default; asking for more throws NotSupportedError in production (Node has no such
// cap, so tests do not catch it). 100 000 is therefore the ceiling here. Because the
// count is stored in the hash and read back on verify, it can be raised later if the
// platform cap is lifted, without breaking existing hashes.
// ---------------------------------------------------------------------------

const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

/** WebCrypto, from the Worker/Node global. */
const subtle = (): SubtleCrypto => {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c?.subtle) throw new Error('WebCrypto no está disponible');
  return c.subtle;
};

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Buffer> {
  const key = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    key,
    HASH_BITS,
  );
  return Buffer.from(bits);
}

/** Hash a password with a fresh random salt. Throws on an empty password. */
export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('La contraseña es obligatoria');
  }
  const salt = new Uint8Array(randomBytes(SALT_BYTES));
  const hash = await derive(password, salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${Buffer.from(salt).toString('base64')}$${hash.toString('base64')}`;
}

/**
 * Check a password against a stored hash. Constant-time on the hash bytes. Never
 * throws: a malformed or unknown-format stored value simply fails to verify. That case
 * is logged (never the value), because no password will ever match such a hash.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    if (typeof password !== 'string' || password.length === 0) return false;
    const parts = typeof stored === 'string' ? stored.split('$') : [];
    const ilegible = () => {
      console.error('stored password hash is unreadable: expected pbkdf2$<iterations>$<salt>$<hash>');
      return false;
    };
    if (parts.length !== 4 || parts[0] !== 'pbkdf2') return ilegible();
    const iterations = Number(parts[1]);
    const salt = Buffer.from(parts[2], 'base64');
    const expected = Buffer.from(parts[3], 'base64');
    if (!Number.isInteger(iterations) || iterations < 1 || salt.length === 0 || expected.length === 0) {
      return ilegible();
    }
    const actual = await derive(password, new Uint8Array(salt), iterations);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch (e) {
    console.error('password check failed:', e instanceof Error ? e.message : e);
    return false;
  }
}
