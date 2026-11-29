import { jwtVerify, createRemoteJWKSet, type JWTVerifyGetKey } from 'jose';
import type { OAuthTokenVerifier } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';

export interface Auth0VerifierOpts {
  /** Auth0 issuer, e.g. https://<tenant>.us.auth0.com/ . Falls back to AUTH0_ISSUER. */
  issuer?: string;
  /** Auth0 API identifier (the token audience = this MCP resource). Falls back to AUTH0_AUDIENCE. */
  audience?: string;
  /** Key source for signature verification. Defaults to the issuer's remote JWKS; injectable in tests. */
  keyResolver?: JWTVerifyGetKey | CryptoKey | Uint8Array;
}

/**
 * Build an OAuthTokenVerifier that validates Auth0 access tokens (RS256) against the
 * issuer's JWKS, enforcing issuer and audience, and maps the claims to AuthInfo.
 *
 * Note: Auth0 access tokens carry `sub` (the stable identity) but usually NOT `email`;
 * email is only present if a custom Auth0 action adds it as a claim. It is surfaced in
 * `extra.email` when available, and left undefined otherwise.
 */
export function createAuth0Verifier(opts: Auth0VerifierOpts = {}): OAuthTokenVerifier {
  const issuer = opts.issuer ?? process.env.AUTH0_ISSUER;
  const audience = opts.audience ?? process.env.AUTH0_AUDIENCE;
  if (!issuer) throw new Error('AUTH0_ISSUER no está configurada');
  if (!audience) throw new Error('AUTH0_AUDIENCE no está configurada');

  const keyResolver =
    opts.keyResolver ?? createRemoteJWKSet(new URL('.well-known/jwks.json', issuer));

  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      // jwtVerify throws on bad signature, wrong issuer/audience, or expiry.
      const { payload } = await jwtVerify(token, keyResolver as Parameters<typeof jwtVerify>[1], {
        issuer,
        audience,
      });
      const sub = typeof payload.sub === 'string' ? payload.sub : undefined;
      if (!sub) throw new Error('token sin sub');

      const scopes =
        typeof payload.scope === 'string' ? payload.scope.split(' ').filter(Boolean) : [];
      const email = typeof payload.email === 'string' ? payload.email : undefined;

      return {
        token,
        clientId: sub,
        scopes,
        expiresAt: typeof payload.exp === 'number' ? payload.exp : undefined,
        resource: URL.canParse(audience) ? new URL(audience) : undefined,
        extra: { email },
      };
    },
  };
}
