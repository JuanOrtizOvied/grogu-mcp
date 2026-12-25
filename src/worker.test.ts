import { describe, it, expect } from 'vitest';
import { handleFetch, type FetchDeps } from './worker.js';
import { buildServer } from './mcp/buildServer.js';

const PUBLIC_URL = 'https://grogu.example.workers.dev';
const ISSUER = 'https://tenant.us.auth0.com/';

const baseDeps = (over: Partial<FetchDeps> = {}): FetchDeps => ({
  authEnabled: true,
  publicUrl: PUBLIC_URL,
  issuer: ISSUER,
  buildServer: () => buildServer(),
  verifyToken: async (t) => {
    if (t !== 'good') throw new Error('bad token');
    return { token: t, clientId: 'c', scopes: [] };
  },
  ...over,
});

const initBody = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'test', version: '0.0.0' },
  },
});

const postUrl = (url: string, headers: Record<string, string> = {}) =>
  new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: initBody,
  });

const post = (headers: Record<string, string> = {}) => postUrl(`${PUBLIC_URL}/mcp`, headers);

const GOOD_TOKEN = 'k'.repeat(30);
const tokenDeps = (over: Partial<FetchDeps> = {}): FetchDeps =>
  baseDeps({ authMode: 'token', verifyToken: undefined, ...over });

describe('REST API (/api)', () => {
  const apiDeps = (over = {}) =>
    baseDeps({
      apiLogin: async (id, pw) =>
        id === 'ana' && pw === 'ok'
          ? { token: 'TKN', expiresAt: '2027-01-01T00:00:00.000Z', refreshToken: 'REF', refreshExpiresAt: '2027-02-01T00:00:00.000Z' }
          : null,
      apiRefresh: async (raw) =>
        raw === 'REF'
          ? { status: 200, body: { token: 'TKN2', token_type: 'Bearer', expira_en: 'A2', refresh_token: 'REF2', refresh_expira_en: 'R2' } }
          : { status: 401, body: { error: 'invalid_token' } },
      apiLogout: async () => ({ status: 204, body: null }),
      apiPortafolio: async (raw) =>
        raw === 'TKN' ? { status: 200, body: { portafolio: { posiciones: [] } } } : { status: 401, body: { error: 'invalid_token' } },
      apiManifiesto: async (raw) =>
        raw === 'TKN' ? { status: 200, body: { manifiesto: { version: 1 } } } : { status: 401, body: { error: 'invalid_token' } },
      ...over,
    });
  const req = (path, init) => handleFetch(new Request(`${PUBLIC_URL}${path}`, init), apiDeps());
  const loginReq = (body, over = {}) =>
    handleFetch(
      new Request(`${PUBLIC_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      apiDeps(over),
    );

  it('POST /api/auth/login returns a token for good credentials', async () => {
    const res = await loginReq({ usuario: 'ana', password: 'ok' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      token: 'TKN',
      token_type: 'Bearer',
      expira_en: '2027-01-01T00:00:00.000Z',
      refresh_token: 'REF',
      refresh_expira_en: '2027-02-01T00:00:00.000Z',
    });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('POST /api/auth/refresh exchanges a refresh token for a fresh pair', async () => {
    const res = await req('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'REF' }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 'TKN2', token_type: 'Bearer', expira_en: 'A2', refresh_token: 'REF2', refresh_expira_en: 'R2' });
  });

  it('refresh is 401 for a bad token, 400 for a missing one, 405/404 off-path', async () => {
    const bad = await req('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: 'nope' }) });
    expect(bad.status).toBe(401);
    const missing = await req('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(missing.status).toBe(400);
    expect((await req('/api/auth/refresh', { method: 'GET' })).status).toBe(405);
    const off = await handleFetch(new Request(`${PUBLIC_URL}/api/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }), baseDeps());
    expect(off.status).toBe(404);
  });

  it('POST /api/auth/logout revokes the presented tokens and returns an empty 204', async () => {
    const seen: Array<[string, string]> = [];
    const res = await handleFetch(
      new Request(`${PUBLIC_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ACC' },
        body: JSON.stringify({ refresh_token: 'REF' }),
      }),
      apiDeps({
        apiLogout: async (r: string, a: string) => {
          seen.push([r, a]);
          return { status: 204, body: null };
        },
      }),
    );
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(seen).toEqual([['REF', 'ACC']]);
  });

  it('login returns 429 with Retry-After when the throttle gate blocks, without checking credentials', async () => {
    let loginCalled = false;
    const res = await handleFetch(
      new Request(`${PUBLIC_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '9.9.9.9' },
        body: JSON.stringify({ usuario: 'ana', password: 'ok' }),
      }),
      apiDeps({
        loginGate: async () => 42,
        apiLogin: async () => {
          loginCalled = true;
          return null;
        },
      }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('42');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect((await res.json()).error).toBe('rate_limited');
    expect(loginCalled).toBe(false);
  });

  it('reserves the attempt BEFORE checking credentials and clears it only on success', async () => {
    const pasos: string[] = [];
    const mk = (password: string) =>
      loginReq(
        { usuario: 'ana', password },
        {
          loginGate: async (k: string) => (pasos.push(`reserva ${k}`), 0),
          loginOk: async (k: string) => void pasos.push(`limpia ${k}`),
          apiLogin: async (_: string, pw: string) => {
            pasos.push('verifica');
            return pw === 'ok' ? { token: 'T', expiresAt: null, refreshToken: 'R', refreshExpiresAt: null } : null;
          },
        },
      );
    expect((await mk('no')).status).toBe(401);
    expect(pasos).toEqual(['reserva sin-ip|ana', 'verifica']);
    pasos.length = 0;
    expect((await mk('ok')).status).toBe(200);
    expect(pasos).toEqual(['reserva sin-ip|ana', 'verifica', 'limpia sin-ip|ana']);
  });

  it('a valid login still works when the throttle store is down', async () => {
    const original = console.error;
    console.error = () => {};
    const falla = async () => {
      throw new Error('relation "intentos_login" does not exist');
    };
    try {
      const res = await loginReq({ usuario: 'ana', password: 'ok' }, { loginGate: falla, loginOk: falla });
      expect(res.status).toBe(200);
      expect((await res.json()).refresh_token).toBe('REF');
    } finally {
      console.error = original;
    }
  });

  it('a JSON body that is not an object is a 400 (login, refresh) and an empty logout, never a 500', async () => {
    for (const body of ['null', '[]', '"x"', '3']) {
      const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body };
      expect((await req('/api/auth/login', init)).status).toBe(400);
      expect((await req('/api/auth/refresh', init)).status).toBe(400);
      expect((await req('/api/auth/logout', init)).status).toBe(204);
    }
  });

  it('logout says so when the tokens could not be revoked', async () => {
    const res = await handleFetch(
      new Request(`${PUBLIC_URL}/api/auth/logout`, { method: 'POST', body: '{"refresh_token":"REF"}' }),
      apiDeps({ apiLogout: async () => ({ status: 503, body: { error: 'server_error' } }) }),
    );
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('server_error');
  });

  it('logout tolerates an empty/invalid body (still 204), rejects wrong method, 404s when unwired', async () => {
    const empty = await req('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
    expect(empty.status).toBe(204);
    expect((await req('/api/auth/logout', { method: 'GET' })).status).toBe(405);
    const off = await handleFetch(new Request(`${PUBLIC_URL}/api/auth/logout`, { method: 'POST' }), baseDeps());
    expect(off.status).toBe(404);
  });

  it('accepts username/email and password/contrasena aliases', async () => {
    expect((await loginReq({ username: 'ana', contrasena: 'ok' })).status).toBe(200);
    expect((await loginReq({ email: 'ana', password: 'ok' })).status).toBe(200);
  });

  it('401 on bad credentials, 400 on missing fields or bad JSON', async () => {
    expect((await loginReq({ usuario: 'ana', password: 'no' })).status).toBe(401);
    expect((await loginReq({ usuario: 'ana' })).status).toBe(400);
    expect((await loginReq('{not json')).status).toBe(400);
  });

  it('login rejects the wrong method and 404s when not wired', async () => {
    expect((await req('/api/auth/login', { method: 'GET' })).status).toBe(405);
    const off = await handleFetch(new Request(`${PUBLIC_URL}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }), baseDeps());
    expect(off.status).toBe(404);
  });

  it('GET /api/portafolio passes the bearer token through and returns its status/body', async () => {
    const ok = await req('/api/portafolio', { headers: { Authorization: 'Bearer TKN' } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ portafolio: { posiciones: [] } });
    const no = await req('/api/portafolio', {});
    expect(no.status).toBe(401);
  });

  it('portafolio rejects the wrong method and 404s when not wired', async () => {
    expect((await req('/api/portafolio', { method: 'POST' })).status).toBe(405);
    const off = await handleFetch(new Request(`${PUBLIC_URL}/api/portafolio`), baseDeps());
    expect(off.status).toBe(404);
  });

  it('GET /api/manifiesto passes the bearer token through and returns its status/body', async () => {
    const ok = await req('/api/manifiesto', { headers: { Authorization: 'Bearer TKN' } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ manifiesto: { version: 1 } });
    const no = await req('/api/manifiesto', {});
    expect(no.status).toBe(401);
  });

  it('manifiesto rejects the wrong method and 404s when not wired', async () => {
    expect((await req('/api/manifiesto', { method: 'POST' })).status).toBe(405);
    const off = await handleFetch(new Request(`${PUBLIC_URL}/api/manifiesto`), baseDeps());
    expect(off.status).toBe(404);
  });

  it('answers CORS preflight', async () => {
    const res = await req('/api/portafolio', { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('GET');
  });

  it('serves the public API docs page at GET /api/docs (no auth, HTML)', async () => {
    const res = await handleFetch(new Request(`${PUBLIC_URL}/api/docs`), baseDeps());
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('/api/auth/login');
    expect(body).toContain('/api/portafolio');
    expect(body).toContain('/api/manifiesto');
    // HEAD returns the headers with no body.
    const head = await handleFetch(new Request(`${PUBLIC_URL}/api/docs`, { method: 'HEAD' }), baseDeps());
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });
});

describe('handleFetch', () => {
  it('GET /health -> 200 ok', async () => {
    const res = await handleFetch(new Request(`${PUBLIC_URL}/health`), baseDeps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('serves protected resource metadata', async () => {
    const res = await handleFetch(
      new Request(`${PUBLIC_URL}/.well-known/oauth-protected-resource`),
      baseDeps(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { resource: string; authorization_servers: string[] };
    expect(body.resource).toBe(`${PUBLIC_URL}/mcp`);
    expect(body.authorization_servers).toContain(ISSUER);
  });

  it('404s the OAuth metadata in token/none mode (no issuer) so hosts do not default to OAuth', async () => {
    const res = await handleFetch(
      new Request(`${PUBLIC_URL}/.well-known/oauth-protected-resource`),
      baseDeps({ issuer: undefined }),
    );
    expect(res.status).toBe(404);
  });

  it('GET and DELETE /mcp -> 405', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await handleFetch(new Request(`${PUBLIC_URL}/mcp`, { method }), baseDeps());
      expect(res.status).toBe(405);
    }
  });

  it('OPTIONS /mcp -> 204', async () => {
    const res = await handleFetch(new Request(`${PUBLIC_URL}/mcp`, { method: 'OPTIONS' }), baseDeps());
    expect(res.status).toBe(204);
  });

  it('unknown path -> 404', async () => {
    const res = await handleFetch(new Request(`${PUBLIC_URL}/nope`), baseDeps());
    expect(res.status).toBe(404);
  });

  it('POST /mcp without bearer when auth on -> 401 with resource_metadata', async () => {
    const res = await handleFetch(post(), baseDeps());
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('resource_metadata=');
  });

  it('POST /mcp with invalid token -> 401', async () => {
    const res = await handleFetch(post({ Authorization: 'Bearer bad' }), baseDeps());
    expect(res.status).toBe(401);
  });

  it('POST /mcp with good token completes initialize', async () => {
    const res = await handleFetch(post({ Authorization: 'Bearer good' }), baseDeps());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { serverInfo: unknown; protocolVersion: string } };
    expect(body.result.serverInfo).toBeDefined();
    expect(body.result.protocolVersion).toBeTruthy();
  });

  it('POST /mcp with auth off reaches transport without a token', async () => {
    const res = await handleFetch(post(), baseDeps({ authEnabled: false, verifyToken: undefined }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { serverInfo: unknown } };
    expect(body.result.serverInfo).toBeDefined();
  });

  it('POST /mcp returns a clean JSON-RPC internal error (not a raw crash) when the server fails', async () => {
    const res = await handleFetch(
      post(),
      baseDeps({
        authEnabled: false,
        verifyToken: undefined,
        buildServer: () => {
          throw new Error('boom');
        },
      }),
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { jsonrpc: string; error: { code: number; message: string } };
    expect(body.jsonrpc).toBe('2.0');
    expect(body.error.code).toBe(-32603);
    expect(body.error.message).toContain('boom');
  });

  it('token mode: POST /mcp without any token -> 401', async () => {
    const res = await handleFetch(post(), tokenDeps());
    expect(res.status).toBe(401);
  });

  it('token mode: POST /mcp with a too-short token -> 401', async () => {
    const res = await handleFetch(postUrl(`${PUBLIC_URL}/mcp?k=short`), tokenDeps());
    expect(res.status).toBe(401);
  });

  it('token mode: valid ?k= token completes initialize', async () => {
    const res = await handleFetch(postUrl(`${PUBLIC_URL}/mcp?k=${GOOD_TOKEN}`), tokenDeps());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { serverInfo: unknown } };
    expect(body.result.serverInfo).toBeDefined();
  });

  it('token mode: valid token via X-Grogu-Token header completes initialize', async () => {
    const res = await handleFetch(post({ 'X-Grogu-Token': GOOD_TOKEN }), tokenDeps());
    expect(res.status).toBe(200);
  });

  it('token mode: valid token in the PATH (/mcp/<token>) completes initialize', async () => {
    // Path form for connectors that drop query strings (e.g. ChatGPT).
    const res = await handleFetch(postUrl(`${PUBLIC_URL}/mcp/${GOOD_TOKEN}`), tokenDeps());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { serverInfo: unknown } };
    expect(body.result.serverInfo).toBeDefined();
  });

  it('token mode: /mcp/<too-short> in the path -> 401', async () => {
    const res = await handleFetch(postUrl(`${PUBLIC_URL}/mcp/short`), tokenDeps());
    expect(res.status).toBe(401);
  });

  it('normalizes a client Accept header the SDK would otherwise 406 (e.g. ChatGPT sends application/json only)', async () => {
    const res = await handleFetch(
      postUrl(`${PUBLIC_URL}/mcp/${GOOD_TOKEN}`, { Accept: 'application/json' }),
      tokenDeps(),
    );
    expect(res.status).toBe(200);
  });

  it('normalizes a missing Accept header to what the transport requires', async () => {
    // Build a request with no Accept at all.
    const req = new Request(`${PUBLIC_URL}/mcp/${GOOD_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: initBody,
    });
    const res = await handleFetch(req, tokenDeps());
    expect(res.status).toBe(200);
  });
});

describe('admin route separation from /mcp', () => {
  it('404s /admin when the admin UI is not wired', async () => {
    const res = await handleFetch(new Request(`${PUBLIC_URL}/admin`), baseDeps());
    expect(res.status).toBe(404);
  });

  it('delegates /admin to the admin handler when wired (HTML, never MCP)', async () => {
    const res = await handleFetch(
      new Request(`${PUBLIC_URL}/admin`),
      baseDeps({
        admin: {
          login: async () => null,
          sesion: async () => null,
          publicUrl: PUBLIC_URL,
          registerAccessToken: async () => 'tok_x',
          listAccessTokens: async () => [],
          deactivateAccessToken: async () => {},
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
  });
});

describe('token allowlist enforcement (TOKEN_REQUIRE_REGISTERED)', () => {
  const registered = (over = {}) =>
    tokenDeps({
      requireRegistered: true,
      getAccessToken: async (subject: string) =>
        subject ? { activo: true, email: 'person@sabbi.io' } : null,
      ...over,
    });

  it('allows a registered, active token', async () => {
    const res = await handleFetch(postUrl(`${PUBLIC_URL}/mcp/${GOOD_TOKEN}`), registered());
    expect(res.status).toBe(200);
  });

  it('rejects a token that is not registered (401)', async () => {
    const res = await handleFetch(
      postUrl(`${PUBLIC_URL}/mcp/${GOOD_TOKEN}`),
      registered({ getAccessToken: async () => null }),
    );
    expect(res.status).toBe(401);
  });

  it('rejects a registered but deactivated token (401)', async () => {
    const res = await handleFetch(
      postUrl(`${PUBLIC_URL}/mcp/${GOOD_TOKEN}`),
      registered({ getAccessToken: async () => ({ activo: false, email: 'x@x.io' }) }),
    );
    expect(res.status).toBe(401);
  });

  it('does not enforce when the flag is off (current behavior preserved)', async () => {
    const res = await handleFetch(
      postUrl(`${PUBLIC_URL}/mcp/${GOOD_TOKEN}`),
      tokenDeps({ getAccessToken: async () => null }),
    );
    expect(res.status).toBe(200);
  });
});
