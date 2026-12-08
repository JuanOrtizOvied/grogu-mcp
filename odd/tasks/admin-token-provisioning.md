# Feature: admin-token-provisioning

## Objective
Let SABBI admins mint per-person connector URLs (token + identity) from an
ADMIN-ONLY web UI, and reject unregistered tokens at /mcp so every session is
tied to a known person. Implements the previously-saved "token allowlist" idea.

## Constraints (user)
- The token issuer must be an ADMIN UI on a separate route (/admin), NEVER an MCP
  tool — Claude/ChatGPT only speak MCP over /mcp and must not reach it.
- Registry lives in the MCP's own DB (grogu). Identity (nombre/apellidos/email/
  empresa) is entered at URL-creation time; no coupling to boba/canon.
- Admin auth = a shared admin secret (ADMIN_SECRET via `wrangler secret`),
  constant-time compared; never in the repo.
- Enforcement behind a flag `TOKEN_REQUIRE_REGISTERED` (default off) so deploying
  the code does not lock out the URLs already handed out; turn on after seeding.

## Data model (grogu, new table `access_tokens`)
subject text PK (= tok_<sha256>, raw token NEVER stored) · nombre · apellidos ·
email · empresa (null) · activo bool default true · notas (null) · created_at.

## Design
- Token gen: crypto.randomUUID() (36 chars ≥ MIN_TOKEN_LENGTH). subject = tokenToSub(token).
- /admin: GET serves login (if no valid cookie) or the admin page; POST /admin/login
  checks ADMIN_SECRET (constant-time) → sets httpOnly+Secure+SameSite cookie =
  sha256(secret) (raw secret not echoed); POST /admin/tokens creates + shows the
  URL once; POST /admin/tokens/deactivate flips activo. All /admin requires the cookie.
- /mcp token mode: if TOKEN_REQUIRE_REGISTERED, look up subject in access_tokens;
  missing or activo=false → 401; else enrich authInfo identity for interactions/portfolios.
- Separation: /admin never reachable with the MCP token; /mcp never serves admin.

## Tasks
- [x] T1 — `access_tokens` in grogu-schema.sql + src/db/accessTokens.ts (create/get/list/deactivate) + tests (fake exec). (1 commit)
- [x] T2 — /admin route in worker.ts: ADMIN_SECRET gate (login → cookie) + UI (form+list+deactivate) + endpoints + tests. (1 commit)
- [x] T3 — enforcement behind TOKEN_REQUIRE_REGISTERED + identity enrichment + tests; DEPLOY.md notes. (1 commit)

### Investor console (user asked to view everything collected per investor from Claude.ai)
An investor = a `users` row (oauth_sub = tok_<hash> = access_tokens.subject). Per investor
we can show: registered identity (access_tokens), portfolio (productos, clasificación,
custodio, PONDERACIÓN % — NEVER montos, which are not stored), interactions (every MCP tool
call incl. canon queries, args already sanitized), manifesto + versions, interview progress.
CONFIDENTIALITY: no montos anywhere — the DB does not hold them.
- [x] T4 — read side: src/db/investors.ts `listInvestors` (users LEFT JOIN access_tokens) + `listInteractionsByUser` in interactions.ts + tests. (1 commit)
- [x] T5 — console UI in adminRoutes: GET /admin/investors (list) + GET /admin/investors/<userId> (detail: identity, portfolio %, interactions, manifesto+versions, interview) + worker wiring + tests. (1 commit)

## Checks
- `npm test`, `tsc -p tsconfig.json`, `tsc -p tsconfig.worker.json`. Schema via `npm run migrate:grogu` (user).

## Delivery
`ask-on-risk`. Branch `feat/admin-token-provisioning`. TDD: enabled (vitest).

## Security notes
- Raw token shown once in the UI, never stored (only its hash/subject). Email/PII stays in grogu, never sent externally.
- ADMIN_SECRET via wrangler secret; constant-time compare; HTTPS only; manual rotation (document in DEPLOY.md).

## Progress log
- 2026-12-07: feature doc; design closed with user (grogu registry, admin-secret UI, flag-gated enforcement).
