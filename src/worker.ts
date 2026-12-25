/**
 * Cloudflare Workers entry.
 *
 * Serves the MCP server over the SDK's Web-standard Streamable HTTP transport.
 * Stateless: every POST /mcp gets a fresh server + transport. Postgres comes from
 * Hyperdrive bindings on `env`. Bundled by wrangler; excluded from the Node `tsc` build.
 *
 * `handleFetch` is pure (everything external is injected) so it is unit-testable.
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { buildServer } from './mcp/buildServer.js';
import { createAuth0Verifier } from './auth/auth0Verifier.js';
import { makeExecutor } from './db/pool.js';
import { buscarProducto } from './db/catalogSearch.js';
import { consultarCanon } from './db/canonSearch.js';
import { embed } from './embeddings/openai.js';
import { getSeriesReturnByName } from './db/seriesReturns.js';
import { getLeafByName, CROSSWALK } from './db/classifyProduct.js';
import { upsertUser } from './db/users.js';
import {
  countInteractionsByTema,
  listInteractionsByUser,
  logInteraction,
  saveInteractionResult,
} from './db/interactions.js';
import { savePortfolio, getPortfolio, updateItemMetadata } from './db/portfolios.js';
import { computeClasificacionUpdates } from './domain/clasificacionBackfill.js';
import {
  saveManifestoVersion,
  getLatestManifesto,
  listManifestoVersions,
  getManifestoVersion,
} from './db/manifestos.js';
import { archivar, listarArchivos } from './db/archivos.js';
import { getConversation, applyTurnPlan } from './db/manifestoConversation.js';
import {
  getCuentaPorLogin,
  getCuentaPorUserId,
  crearCuenta,
  restablecerCuenta,
  desactivarCuenta,
  listarAdmins,
} from './db/cuentas.js';
import { issueApiToken, verifyApiToken, revokeApiToken, rotarRefreshToken } from './db/apiTokens.js';
import { hashPassword, verifyPassword } from './auth/password.js';
import { loginService, portafolioService, manifiestoService, refreshService, logoutService } from './api/service.js';
import { registrarIntentoLogin, limpiarIntentosLogin, purgarIntentosLogin } from './db/intentosLogin.js';
import { segundosDeEspera, claveLimite, sinFallar, VENTANA_MS } from './api/rateLimit.js';
import { loadApiDocsHtml } from './ui/apiDocs.js';
import {
  adminLogin,
  adminSesion,
  crearAcceso,
  crearAccesosFaltantes,
  resetearAcceso,
  getAcceso,
  desactivarAcceso,
  crearAdmin,
  type AccesoDeps,
} from './admin/acceso.js';
import { randomBytes } from 'node:crypto';
import { isValidToken, tokenToSub } from './auth/tokenAuth.js';
import { handleAdmin, type AdminDeps } from './admin/adminRoutes.js';
import {
  registerAccessToken,
  listAccessTokens,
  deactivateAccessToken,
  updateAccessToken,
  getAccessToken,
} from './db/accessTokens.js';
import { listInvestors, getInvestor } from './db/investors.js';
import { loadArchivo, loadInteractionsPage, loadInvestorDetail, type InvestorDataDeps } from './admin/investorData.js';
import { encryptToken, decryptToken } from './admin/tokenCrypto.js';
import { itemsToPosiciones } from './mcp/userContext.js';
import { lookThroughAllocation, classifyPositionsToTemplate } from './domain/lookThrough.js';
import { makeLlmLeafClassifier, composeLeafClassifier } from './domain/leafClassifier.js';
import { generarExcelDesdeAsignacion } from './excel/generate.js';

/** How the /mcp endpoint authenticates. */
export type AuthMode = 'oauth' | 'token' | 'none';

export interface FetchDeps {
  authEnabled: boolean;
  /** Auth strategy; defaults from authEnabled (true→oauth, false→none) when omitted. */
  authMode?: AuthMode;
  publicUrl: string;
  issuer?: string;
  buildServer: () => McpServer;
  verifyToken?: (token: string) => Promise<unknown>;
  /** Admin token-provisioning UI (/admin). When absent, /admin is 404 (not wired). */
  admin?: AdminDeps;
  /** Token mode only: reject tokens not pre-registered/active in access_tokens. */
  requireRegistered?: boolean;
  getAccessToken?: (subject: string) => Promise<{ activo: boolean; email: string } | null>;
  /** Auth service: username/email + password -> access + refresh tokens. Absent → /api/auth/login is 404. */
  apiLogin?: (
    identificador: string,
    password: string,
  ) => Promise<{ token: string; expiresAt: string | null; refreshToken: string; refreshExpiresAt: string | null } | null>;
  /** Refresh service: a valid refresh token -> a fresh pair. Absent → /api/auth/refresh is 404. */
  apiRefresh?: (rawRefresh: string) => Promise<{ status: number; body: unknown }>;
  /** Logout service: revoke the presented refresh/access tokens. Absent → /api/auth/logout is 404. */
  apiLogout?: (rawRefresh: string, rawAccess: string) => Promise<{ status: number; body: unknown }>;
  /** Login throttle: counts this attempt and returns the seconds to wait (0 = go on). Absent → no rate limiting. */
  loginGate?: (clave: string) => Promise<number>;
  /** Clear a key's attempts after a successful login. */
  loginOk?: (clave: string) => Promise<void>;
  /** Portfolio service: a bearer token -> { status, body }. Absent → /api/portafolio is 404. */
  apiPortafolio?: (rawToken: string) => Promise<{ status: number; body: unknown }>;
  /** Manifesto service: a bearer token -> { status, body }. Absent → /api/manifiesto is 404. */
  apiManifiesto?: (rawToken: string) => Promise<{ status: number; body: unknown }>;
}

const METADATA_PATH = '/.well-known/oauth-protected-resource';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

/** The JSON object in the body, or null when it is missing, malformed or not an object. */
async function leerObjetoJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function handleFetch(request: Request, deps: FetchDeps): Promise<Response> {
  const { pathname } = new URL(request.url);
  const method = request.method;

  if (pathname === '/health' && method === 'GET') return json({ status: 'ok' });

  if (pathname === METADATA_PATH && method === 'GET') {
    // Only advertise OAuth when we actually use it (an issuer is set). In token/none
    // mode this endpoint 404s so hosts (Claude.ai) don't mis-detect the server as
    // OAuth-protected and default the sign-in method to OAuth.
    if (!deps.issuer) return json({ error: 'not_found' }, 404);
    return json({
      resource: `${deps.publicUrl}/mcp`,
      authorization_servers: [deps.issuer],
    });
  }

  // ADMIN-ONLY token provisioning, on a route fully separate from /mcp. Claude and
  // ChatGPT only speak MCP over /mcp, so they never reach this. 404 when not wired.
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    if (!deps.admin) return json({ error: 'not_found' }, 404);
    return handleAdmin(request, deps.admin);
  }

  // Public, no-auth API reference page, so the services can be shared by URL.
  if (pathname === '/api/docs' && (method === 'GET' || method === 'HEAD')) {
    return new Response(method === 'HEAD' ? null : loadApiDocsHtml(), {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
    });
  }

  // REST API for other systems: authenticate with username/password, then read the
  // authenticated investor's portfolio with the returned bearer token. Server-to-server;
  // permissive CORS is harmless because auth is a bearer token, not a cookie.
  if (
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/refresh' ||
    pathname === '/api/auth/logout' ||
    pathname === '/api/portafolio' ||
    pathname === '/api/manifiesto'
  ) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };
    const apiJson = (body: unknown, status = 200) => json(body, status, cors);
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (pathname === '/api/auth/login') {
      if (method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);
      if (!deps.apiLogin) return apiJson({ error: 'not_found' }, 404);
      const body = await leerObjetoJson(request);
      if (!body) return apiJson({ error: 'invalid_request', error_description: 'Cuerpo JSON inválido.' }, 400);
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      const identificador = str(body.usuario) || str(body.username) || str(body.email);
      const password = str(body.password) || str(body.contrasena) || str(body['contraseña']);
      if (!identificador || !password) {
        return apiJson({ error: 'invalid_request', error_description: 'Faltan usuario y/o contraseña.' }, 400);
      }
      const clave = claveLimite(request.headers.get('CF-Connecting-IP') ?? '', identificador);
      // Without its store there is no throttling, but valid logins must still work.
      const espera = (await sinFallar('login throttle', async () => deps.loginGate?.(clave))) ?? 0;
      if (espera > 0) {
        return json(
          { error: 'rate_limited', error_description: 'Demasiados intentos fallidos. Inténtalo más tarde.' },
          429,
          { ...cors, 'Retry-After': String(espera) },
        );
      }
      const r = await deps.apiLogin(identificador, password);
      if (!r) {
        return apiJson({ error: 'invalid_credentials', error_description: 'Usuario o contraseña incorrectos.' }, 401);
      }
      await sinFallar('clear login attempts', async () => deps.loginOk?.(clave));
      return apiJson({
        token: r.token,
        token_type: 'Bearer',
        expira_en: r.expiresAt,
        refresh_token: r.refreshToken,
        refresh_expira_en: r.refreshExpiresAt,
      });
    }

    if (pathname === '/api/auth/refresh') {
      if (method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);
      if (!deps.apiRefresh) return apiJson({ error: 'not_found' }, 404);
      const body = await leerObjetoJson(request);
      if (!body) return apiJson({ error: 'invalid_request', error_description: 'Cuerpo JSON inválido.' }, 400);
      const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : '';
      if (!refreshToken) {
        return apiJson({ error: 'invalid_request', error_description: 'Falta refresh_token.' }, 400);
      }
      const { status, body: out } = await deps.apiRefresh(refreshToken);
      return apiJson(out, status);
    }

    if (pathname === '/api/auth/logout') {
      if (method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);
      if (!deps.apiLogout) return apiJson({ error: 'not_found' }, 404);
      // Lenient on purpose: logout is best-effort and idempotent, so an empty or
      // invalid body is fine — we still revoke the bearer access token if present.
      const body = await leerObjetoJson(request);
      const refreshToken = typeof body?.refresh_token === 'string' ? body.refresh_token : '';
      const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') ?? '');
      const { status, body: out } = await deps.apiLogout(refreshToken, bearer?.[1] ?? '');
      return status === 204 ? new Response(null, { status, headers: cors }) : apiJson(out, status);
    }

    // GET /api/portafolio and GET /api/manifiesto both read the authenticated
    // investor's data with the bearer access token.
    if (method !== 'GET') return apiJson({ error: 'method_not_allowed' }, 405);
    const servicio = pathname === '/api/manifiesto' ? deps.apiManifiesto : deps.apiPortafolio;
    if (!servicio) return apiJson({ error: 'not_found' }, 404);
    const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') ?? '');
    const { status, body } = await servicio(bearer?.[1] ?? '');
    return apiJson(body, status);
  }

  // Accept the MCP endpoint as /mcp or /mcp/<token>. The path form carries the account
  // token as a path segment, which survives connectors that drop query strings (ChatGPT),
  // in addition to ?k= and the X-Grogu-Token header.
  const isMcp = pathname === '/mcp' || pathname.startsWith('/mcp/');
  if (isMcp) {
    const pathToken = pathname.startsWith('/mcp/')
      ? decodeURIComponent(pathname.slice('/mcp/'.length))
      : '';
    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers':
            'Content-Type, Authorization, mcp-session-id, mcp-protocol-version',
        },
      });
    }
    if (method !== 'POST') {
      return json(
        { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null },
        405,
      );
    }

    const mode: AuthMode = deps.authMode ?? (deps.authEnabled ? 'oauth' : 'none');
    let authInfo: unknown;
    if (mode === 'oauth') {
      const unauthorized = () =>
        json({ error: 'invalid_token' }, 401, {
          'WWW-Authenticate': `Bearer resource_metadata="${deps.publicUrl}${METADATA_PATH}"`,
        });
      const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') ?? '');
      if (!match || !deps.verifyToken) return unauthorized();
      try {
        authInfo = await deps.verifyToken(match[1]);
      } catch {
        return unauthorized();
      }
    } else if (mode === 'token') {
      // No-login mode: a pre-shared per-account token in the URL (?k=) or the
      // X-Grogu-Token header identifies the account. No Auth0, no expiry.
      const token =
        pathToken ||
        new URL(request.url).searchParams.get('k') ||
        request.headers.get('X-Grogu-Token') ||
        '';
      if (!isValidToken(token)) {
        return json(
          {
            error: 'invalid_token',
            error_description: `Falta la token de cuenta (/mcp/<token> o ?k=...) o es demasiado corta.`,
          },
          401,
        );
      }
      const subject = tokenToSub(token);
      if (deps.requireRegistered) {
        // Allowlist: only tokens minted in /admin (and still active) may connect.
        const row = deps.getAccessToken ? await deps.getAccessToken(subject) : null;
        if (!row || !row.activo) {
          return json(
            {
              error: 'invalid_token',
              error_description: 'Esta token no está autorizada. Pedí una URL de acceso al administrador.',
            },
            401,
          );
        }
        // Enrich identity so interactions/portfolios record the real person.
        authInfo = { clientId: subject, extra: { email: row.email } };
      } else {
        authInfo = { clientId: subject };
      }
    }

    // Harden the transport boundary: tool-level failures are already caught inside
    // the tools (they return isError results). This catch is for everything OUTSIDE
    // request processing — building the server, connecting the transport, an
    // unexpected transport fault — so an uncaught throw becomes a structured
    // JSON-RPC error instead of Cloudflare's opaque "Worker threw an exception" 500.
    // The MCP StreamableHTTP transport rejects a POST with 406 unless its Accept header
    // lists BOTH application/json and text/event-stream — even `Accept: */*` or a missing
    // header fails. Some hosts (ChatGPT) send a simpler Accept, so normalize it to what the
    // transport requires. Harmless for clients (Claude) that already send both.
    const headers = new Headers(request.headers);
    headers.set('accept', 'application/json, text/event-stream');
    const mcpRequest = new Request(request, { headers });

    try {
      const server = deps.buildServer();
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      return await transport.handleRequest(
        mcpRequest,
        mode === 'none' ? undefined : { authInfo: authInfo as any },
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Internal error';
      return json(
        { jsonrpc: '2.0', error: { code: -32603, message: `Internal error: ${message}` }, id: null },
        500,
      );
    }
  }

  return json({ error: 'not_found' }, 404);
}

export interface HyperdriveBinding {
  connectionString: string;
}

export interface Env {
  HYPERDRIVE_BOBA: HyperdriveBinding;
  HYPERDRIVE_GROGU: HyperdriveBinding;
  HYPERDRIVE_CANON: HyperdriveBinding;
  AUTH_ENABLED: string;
  /** 'oauth' (default) | 'token' (no-login, per-account token) | 'none'. Falls back to AUTH_ENABLED. */
  AUTH_MODE?: string;
  PUBLIC_URL: string;
  AUTH0_ISSUER: string;
  AUTH0_AUDIENCE: string;
  OPENAI_API_KEY: string;
  /** '1'/'true' → reject tokens not pre-registered in access_tokens. Default off. */
  TOKEN_REQUIRE_REGISTERED?: string;
  /** Secret key to encrypt tokens at rest so /admin can copy their URL. Absent → tokens stay hash-only (no copy). */
  TOKEN_ENC_KEY?: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const envMode = env.AUTH_MODE as AuthMode | undefined;
    const authMode: AuthMode =
      envMode === 'oauth' || envMode === 'token' || envMode === 'none'
        ? envMode
        : env.AUTH_ENABLED !== 'false'
          ? 'oauth'
          : 'none';
    const authEnabled = authMode === 'oauth';
    const publicUrl = (env.PUBLIC_URL ?? '').replace(/\/$/, '');

    const boba = makeExecutor(env.HYPERDRIVE_BOBA.connectionString);
    const grogu = makeExecutor(env.HYPERDRIVE_GROGU.connectionString);
    const canon = makeExecutor(env.HYPERDRIVE_CANON.connectionString);
    const apiKey = env.OPENAI_API_KEY;

    const buildWired = () =>
      buildServer({
        buscarProducto: (o) => buscarProducto(boba.executor, o),
        consultarCanon: (o) => consultarCanon(canon.executor, (t) => embed(t, { apiKey }), o),
        getSeriesReturn: (n) => getSeriesReturnByName(boba.executor, n),
        getLeaf: (n) => getLeafByName(boba.executor, n),
        persistence: {
          upsertUser: (i) => upsertUser(grogu.executor, i),
          logInteraction: (i) => logInteraction(grogu.executor, i),
          saveInteractionResult: (id, r) => saveInteractionResult(grogu.executor, id, r),
          savePortfolio: (u, items, completo) => savePortfolio(grogu.executor, u, items, completo),
          getPortfolio: (u) => getPortfolio(grogu.executor, u),
          saveManifesto: (u, m) => saveManifestoVersion(grogu.executor, u, m),
          getManifesto: (u) => getLatestManifesto(grogu.executor, u),
          listManifestoVersions: (u) => listManifestoVersions(grogu.executor, u),
          getManifestoVersion: (u, v) => getManifestoVersion(grogu.executor, u, 'default', v),
          getConversation: (u) => getConversation(grogu.executor, u),
          applyTurnPlan: (u, plan) => applyTurnPlan(grogu.executor, u, plan),
        },
      });

    const verifier = authEnabled
      ? createAuth0Verifier({ issuer: env.AUTH0_ISSUER, audience: env.AUTH0_AUDIENCE })
      : undefined;

    const encKey = env.TOKEN_ENC_KEY;
    // Recompute homologation for OLD portfolios (saved before classification was persisted):
    // catalog fuzzy (getLeafByName over the boba catalog) first, then the LLM fallback.
    const adminClassifier = composeLeafClassifier(
      (n) => getLeafByName(boba.executor, n),
      makeLlmLeafClassifier({ apiKey }),
    );
    const accesoDeps: AccesoDeps = {
      getCuentaPorLogin: (ident) => getCuentaPorLogin(grogu.executor, ident),
      getCuentaPorUserId: (userId) => getCuentaPorUserId(grogu.executor, userId),
      crearCuenta: (c) => crearCuenta(grogu.executor, c),
      restablecer: (id, hash) => restablecerCuenta(grogu.executor, id, hash),
      desactivar: (id) => desactivarCuenta(grogu.executor, id),
      verifyPassword: (plain, stored) => verifyPassword(plain, stored),
      hashPassword: (plain) => hashPassword(plain),
      issueSession: async (cuentaId) =>
        (await issueApiToken(grogu.executor, cuentaId, { proposito: 'sesion', ttlMs: 8 * 60 * 60 * 1000 })).raw,
      verifyApiToken: async (raw) => {
        const r = await verifyApiToken(grogu.executor, raw);
        return r ? { rol: r.rol, username: r.username } : null;
      },
      generarPassword: () => randomBytes(9).toString('base64url'),
    };

    const investorReads: InvestorDataDeps = {
      getInvestor: (id) => getInvestor(grogu.executor, id),
      getPortfolio: (id, name) => getPortfolio(grogu.executor, id, name),
      listInteractions: (id, o) => listInteractionsByUser(grogu.executor, id, o),
      countInteractions: (id) => countInteractionsByTema(grogu.executor, id),
      getManifesto: (id, name) => getLatestManifesto(grogu.executor, id, name),
      listManifestoVersions: (id, name) => listManifestoVersions(grogu.executor, id, name),
      getConversation: (id, name) => getConversation(grogu.executor, id, name),
      listArchivos: (id) => listarArchivos(grogu.executor, id),
      getAcceso: (id) => getAcceso(accesoDeps, id),
      // Prefer the classification persisted at save time; recompute (catalog → LLM) only when absent.
      classifyPositions: (posiciones) =>
        classifyPositionsToTemplate(posiciones, adminClassifier, CROSSWALK, { preferStored: true }),
    };
    // One budget of attempts per ip|usuario, shared by the API login and /admin/login.
    const limiteLogin = {
      loginGate: async (clave: string) => {
        const estado = await registrarIntentoLogin(grogu.executor, clave, VENTANA_MS);
        // A new key adds a row, so it also pays for removing finished ones.
        if (estado.intentos === 1) {
          await sinFallar('purge login attempts', () => purgarIntentosLogin(grogu.executor, VENTANA_MS));
        }
        return segundosDeEspera(estado);
      },
      loginOk: (clave: string) => limpiarIntentosLogin(grogu.executor, clave),
    };

    // Admins live in `cuentas`; the console is always reachable and only a valid
    // admin account gets in. The first admin is inserted directly in the DB (DEPLOY.md).
    const admin: AdminDeps = {
          login: (ident, password) => adminLogin(accesoDeps, ident, password),
          ...limiteLogin,
          sesion: (raw) => adminSesion(accesoDeps, raw),
          logout: (raw) => revokeApiToken(grogu.executor, raw),
          crearAcceso: (userId, input) => crearAcceso(accesoDeps, userId, input),
          crearAccesosFaltantes: async () => {
            const investors = await listInvestors(grogu.executor);
            return crearAccesosFaltantes(
              accesoDeps,
              investors.map((i) => ({
                userId: i.userId,
                nombre: `${i.nombre ?? ''} ${i.apellidos ?? ''}`.trim() || i.display_name || i.userId,
                email: i.tokenEmail ?? i.email ?? null,
              })),
            );
          },
          resetearAcceso: (userId) => resetearAcceso(accesoDeps, userId),
          desactivarAcceso: (userId) => desactivarAcceso(accesoDeps, userId),
          listarAdmins: async () => {
            const rows = await listarAdmins(grogu.executor);
            return rows.map((c) => ({ id: c.id, username: c.username, email: c.email, activo: c.activo, createdAt: c.createdAt }));
          },
          crearAdmin: (input) => crearAdmin(accesoDeps, input),
          desactivarAdmin: (cuentaId) => desactivarCuenta(grogu.executor, cuentaId),
          publicUrl,
          registerAccessToken: (raw, id) =>
            registerAccessToken(grogu.executor, raw, id, encKey ? encryptToken(raw, encKey) : null),
          decryptToken: encKey ? (enc) => decryptToken(enc, encKey) : undefined,
          listAccessTokens: () => listAccessTokens(grogu.executor),
          deactivateAccessToken: (s) => deactivateAccessToken(grogu.executor, s),
          updateAccessToken: (s, id) => updateAccessToken(grogu.executor, s, id),
          listInvestors: () => listInvestors(grogu.executor),
          getInvestor: (userId) => loadInvestorDetail(investorReads, userId),
          getInteractions: (userId, opts) => loadInteractionsPage(investorReads, userId, opts),
          getArchivo: (userId, archivoId) => loadArchivo(investorReads, userId, archivoId),
          resetear: (userId, tipo) => archivar(grogu.executor, userId, tipo),
          descargarExcelInversionista: async (userId) => {
            const portfolio = await getPortfolio(grogu.executor, userId);
            if (!portfolio) return null;
            const posiciones = itemsToPosiciones(portfolio.items);
            if (posiciones.length === 0) return null;
            // Prefer the stored homologation; recompute (catalog → LLM) only for products without it.
            const { rows, unresolved } = await lookThroughAllocation(posiciones, adminClassifier, CROSSWALK, {
              preferStored: true,
              proporciones: true, // stored positions carry weights (%), never amounts
            });
            const bytes = await generarExcelDesdeAsignacion(rows);
            return { bytes, filename: 'portafolio-sabbi.xlsx', unresolved };
          },
          clasificarInversionista: async (userId) => {
            const portfolio = await getPortfolio(grogu.executor, userId);
            if (!portfolio) return null;
            const items = portfolio.items
              .filter((it): it is typeof it & { id: string } => typeof it.id === 'string')
              .map((it) => ({ id: it.id, metadata: (it.metadata ?? null) as Record<string, unknown> | null }));
            // Fresh recompute (catalog → LLM) for the missing/unresolved ones; persist in place by id.
            const { updates, stats } = await computeClasificacionUpdates(items, adminClassifier, CROSSWALK);
            for (const u of updates) await updateItemMetadata(grogu.executor, u.id, u.metadata);
            return stats;
          },
        };

    try {
      return await handleFetch(request, {
        authEnabled,
        authMode,
        publicUrl,
        issuer: authMode === 'oauth' ? env.AUTH0_ISSUER : undefined,
        buildServer: buildWired,
        verifyToken: verifier ? (t) => verifier.verifyAccessToken(t) : undefined,
        admin,
        requireRegistered:
          env.TOKEN_REQUIRE_REGISTERED === '1' || env.TOKEN_REQUIRE_REGISTERED === 'true',
        getAccessToken: (s) => getAccessToken(grogu.executor, s),
        apiLogin: (identificador, password) =>
          loginService(
            {
              getCuentaPorLogin: (id) => getCuentaPorLogin(grogu.executor, id),
              verifyPassword,
              issueApiToken: (cuentaId, proposito) => issueApiToken(grogu.executor, cuentaId, { proposito }),
            },
            identificador,
            password,
          ),
        ...limiteLogin,
        apiRefresh: (rawRefresh) =>
          refreshService({ rotarRefresh: (t) => rotarRefreshToken(grogu.executor, t) }, rawRefresh),
        apiLogout: (rawRefresh, rawAccess) =>
          logoutService(
            { revokeApiToken: (t) => revokeApiToken(grogu.executor, t) },
            { refreshToken: rawRefresh, accessToken: rawAccess },
          ),
        apiPortafolio: (raw) =>
          portafolioService(
            {
              verifyApiToken: (t) => verifyApiToken(grogu.executor, t),
              getPortfolio: (u) => getPortfolio(grogu.executor, u),
            },
            raw,
          ),
        apiManifiesto: (raw) =>
          manifiestoService(
            {
              verifyApiToken: (t) => verifyApiToken(grogu.executor, t),
              getLatestManifesto: (u) => getLatestManifesto(grogu.executor, u),
            },
            raw,
          ),
      });
    } finally {
      ctx.waitUntil(
        Promise.allSettled([boba.close(), grogu.close(), canon.close()]).then(() => {}),
      );
    }
  },
} satisfies ExportedHandler<Env>;
