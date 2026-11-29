import { describe, it, expect } from 'vitest';
import { generateKeyPair, SignJWT } from 'jose';
import { createAuth0Verifier } from './auth0Verifier.js';

const ISSUER = 'https://tenant.us.auth0.com/';
const AUDIENCE = 'https://grogu-mcp/api';

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const sign = (
    claims: Record<string, unknown>,
    over: { iss?: string; aud?: string; sub?: string } = {},
  ) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(over.iss ?? ISSUER)
      .setAudience(over.aud ?? AUDIENCE)
      .setSubject(over.sub ?? 'auth0|123')
      .setExpirationTime('1h')
      .sign(privateKey);
  const verifier = createAuth0Verifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    keyResolver: publicKey,
  });
  return { sign, verifier };
}

describe('createAuth0Verifier', () => {
  it('verifies a valid token and maps claims to AuthInfo', async () => {
    const { sign, verifier } = await setup();
    const token = await sign({ scope: 'mcp read', email: 'a@b.com' });
    const info = await verifier.verifyAccessToken(token);
    expect(info.clientId).toBe('auth0|123');
    expect(info.scopes).toEqual(['mcp', 'read']);
    expect(info.extra?.email).toBe('a@b.com');
    expect(info.token).toBe(token);
  });

  it('rejects a token with the wrong audience', async () => {
    const { sign, verifier } = await setup();
    const token = await sign({}, { aud: 'https://wrong/api' });
    await expect(verifier.verifyAccessToken(token)).rejects.toThrow();
  });

  it('rejects a token with the wrong issuer', async () => {
    const { sign, verifier } = await setup();
    const token = await sign({}, { iss: 'https://evil.example/' });
    await expect(verifier.verifyAccessToken(token)).rejects.toThrow();
  });

  it('throws when issuer or audience config is missing', () => {
    expect(() => createAuth0Verifier({ audience: AUDIENCE })).toThrow('AUTH0_ISSUER');
    expect(() => createAuth0Verifier({ issuer: ISSUER })).toThrow('AUTH0_AUDIENCE');
  });
});
