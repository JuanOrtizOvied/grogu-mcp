# Feature: user-auth-persistence

## Objective
Identify every person using grogu-mcp via OAuth (Auth0), and persist, per user, three
separate concerns: (1) identity/profile, (2) their portfolio, (3) their tool interactions.

## Decisions (locked by user)
- Auth: **OAuth**, external IdP = **Auth0**. grogu is an OAuth **Resource Server** only;
  it validates Auth0 JWTs and never stores passwords.
- Workflow: **ODD** (not SDD).
- Data lives in a NEW grogu-owned Postgres (env `GROGU_DATABASE_URL`), separate from
  boba-fett (catalog) and wan-kenobi (canon).

## Verified facts (SDK + architecture)
- Installed `@modelcontextprotocol/sdk` v1 has `server/auth`: `requireBearerAuth(...)` Express
  middleware + `OAuthTokenVerifier` interface (`verifyAccessToken(token) => AuthInfo`).
- On success the middleware sets `req.auth: AuthInfo` ({ token, clientId, scopes, expiresAt,
  resource, extra }). The StreamableHTTP transport forwards it to tool handlers as
  `extra.authInfo`.
- Auth0 validation: verify JWT signature against Auth0 JWKS, check `iss`
  (`https://<tenant>/`) and `aud` (Auth0 API identifier). New dep: **`jose`** (JWT/JWKS).
- OAuth needs a public HTTPS endpoint + Claude connector doing the flow; dev via tunnel.
  grogu must expose OAuth Protected Resource Metadata pointing to Auth0 as the AS.

## Scope / Privacy
- Portfolio = sensitive financial data: consider retention; no secrets in `interactions`.
- `interactions` can only capture what passes through tools (tool name + sanitized args +
  timestamp), NOT the full conversation. Set this expectation in docs.

## Data model (new grogu schema; identity keyed by Auth0 sub)
- `users`: id (uuid), oauth_sub (unique), email, display_name, timestamps. No password.
- `portfolios`: id, user_id FK, name, timestamps; unique(user_id, name).
- `portfolio_items`: id, portfolio_id FK, producto, ticker_isin, monto, moneda, custodio,
  metadata jsonb (full position), created_at.
- `interactions`: id, user_id FK (null on delete), tool, args jsonb (sanitized), created_at.

## Tasks (TDD, incremental)
- [x] T1: `src/db/groguPool.ts` (lazy pool from GROGU_DATABASE_URL) + `src/db/grogu-schema.sql`
      (4 tables, idempotent) + `src/db/migrate-grogu.ts` with `npm run migrate:grogu`. ✓ groguPool.test green, build+66 tests.
- [x] T2: `src/db/users.ts` — `upsertUser` (ON CONFLICT oauth_sub) + `findUserBySub`. ✓ users.test green.
- [x] T3: `src/db/portfolios.ts` — `savePortfolio` (upsert portfolio → replace items; non-transactional, noted)
      + `getPortfolio`. ✓ portfolios.test green.
- [x] T4: `src/db/interactions.ts` — `logInteraction` + `sanitizeArgs` (redacts secret-looking keys, top + 1 nested level). ✓ interactions.test green.
- [x] T5: `src/auth/auth0Verifier.ts` — `createAuth0Verifier` (OAuthTokenVerifier) validating Auth0 JWT
      (RS256) via jose JWKS, enforcing iss + aud, mapping to AuthInfo (clientId=sub, scopes, extra.email).
      Injectable keyResolver; unit tests sign with a local RS256 key (no network). ✓ 4 tests green. Dep: jose@6.
      CAVEAT: Auth0 access tokens usually lack `email` (only `sub`); email is optional (custom action or /userinfo).
- [x] T6: `src/server.ts` — `requireBearerAuth` + `createAuth0Verifier` behind `AUTH_ENABLED`, RFC 9728
      `/.well-known/oauth-protected-resource` endpoint; anonymous fallback unchanged when flag off. ✓ build clean.
      (Server entrypoint not unit-tested — app.listen; compile-checked + e2e later.)
- [x] T7: user-aware tools in `src/mcp/userContext.ts` + `buildServer.ts` — `recordToolCall` (best-effort
      upsert+log, never throws), all 4 tools log interactions, `mostrar_dashboard` saves the portfolio,
      new `mi_portafolio` tool reads it. ✓ userContext.test (6) + buildServer.test (+2). 96 tests green.
- [x] T8: README documents all new tools, env vars, the Auth0 setup steps, the protected-resource
      endpoint, migration, and the honest limits (interaction scope, email caveat, non-transactional save).
      `.env`/`.env.example` lines provided (user adds them; agent is permission-blocked on .env*).

## Env (new)
- `GROGU_DATABASE_URL` (grogu tables)
- `AUTH0_ISSUER` (e.g. https://<tenant>.us.auth0.com/)
- `AUTH0_AUDIENCE` (Auth0 API identifier = this MCP's resource)
- `AUTH_ENABLED` (true in prod; when false/unset in dev, server runs without auth)

## Verification
- `npm run build` + `npm test` per task (unit green; no DB/network in unit tests).
- E2E (user): create Auth0 tenant/API, set env, apply schema, run behind a tunnel, connect the
  Claude connector, confirm identity + persistence. Not achievable without the user's Auth0 setup.

## TDD
Enabled (strict). Runner `npx vitest run`. RED before GREEN per task.

## Route
Mostly delegated-direct writers per task (2+ non-trivial files each); parent defines schema/spec and verifies.

## Progress / Evidence
- All 8 tasks implemented; build clean, 96 tests green (unit only; live catalog/canon tests run if env present).
- Verified SDK auth flow: requireBearerAuth sets req.auth -> transport forwards -> tool extra.authInfo
  (streamableHttp.js:131, protocol.d.ts:181); registerAppTool handlers also get extra.
- Commits: 44bb678 (doc), 2c25a5a (T1), bc079a0 (T2-T4), b757efc (T5), bd8e1ff (T6-T7), + T8 docs.
- NOT yet e2e-validated: needs the user to (1) create a `grogu` Postgres + set GROGU_DATABASE_URL +
  `npm run migrate:grogu`; (2) set up Auth0 (tenant, API audience, Google connection) + env + a public
  tunnel; then connect the Claude connector and confirm identity + persistence.
- Follow-ups: wrap savePortfolio in a transaction; optionally fetch email via /userinfo or an Auth0 action.

### E2E validated (2026-11-29) — real Auth0 OAuth + persistence
Token verified live: `sub=auth0|6b0bc...`, `aud=<tunnel>/mcp`. After a real tool call, the grogu DB held
the user, 5 interactions (buscar_producto ×3, mi_portafolio, mostrar_dashboard) and a 3-item portfolio.
Two code fixes found during e2e: pg ESM import (0974488) and the DNS-rebinding allowedHosts (228a925).

**Auth0 + Claude MCP connector recipe (DCR → third-party `tpc_` client):**
- Settings → Advanced: Dynamic Client Registration ON (Strict); Enable Application Connections ON;
  **Resource Parameter Compatibility Profile ON** (so Auth0 honors the RFC 8707 `resource` param).
- Create an API whose **Identifier = the EXACT MCP resource URL** (`PUBLIC_URL/mcp`); that becomes `aud`.
- API → Settings → **Default Permissions for third-party applications → User-delegated Access = "All"**.
  The "Application Access Policy" ("All apps allowed") is FIRST-PARTY only; third-party clients ALWAYS
  need an explicit permission grant.
- Authentication → the connection (e.g. Username-Password-Authentication) → **Promote Connection to
  Domain Level** (third-party clients can only use domain-level connections).
- Our `.env`: `AUTH0_AUDIENCE` = that same MCP resource URL; `PUBLIC_URL` = the tunnel; `AUTH_ENABLED=true`.
- Brittleness: with an ephemeral tunnel the `aud` is tied to the URL, so a tunnel restart means recreating
  the API + updating `AUTH0_AUDIENCE`/`PUBLIC_URL`. A stable domain (named cloudflare tunnel) avoids this.
- Observed Auth0 log error progression (each a distinct gate): "Service not found" → resource/API Identifier;
  "Client tpc_... is not authorized to access resource server" → third-party default permissions;
  "no connections enabled for the client" → promote connection to domain level → success.
