# Deploying grogu-mcp to Cloudflare Workers (Free)

grogu-mcp runs **on Cloudflare Workers (Free plan)**: `src/worker.ts` serves the MCP server over the
MCP SDK's **Web-standard Streamable HTTP transport**, reaching the three Postgres databases through
**Hyperdrive** (free). No container, no Docker, no separate host, no AWS, no Workers Paid plan.

```
Claude  ──HTTPS──►  Worker (src/worker.ts)  ──►  WebStandard MCP transport  ──►  buildServer() tools
                                                        └─ pg over Hyperdrive ─►  your Postgres (public + SSL)
```

CI/CD is GitHub Actions: **CI** builds, type-checks the Worker and runs tests; **CD** runs `wrangler deploy`
after CI passes on `main`.

## Prerequisites
- A Cloudflare account on the **Free plan** (Workers Paid is NOT required — no Durable Objects, no
  Containers). Hyperdrive is free (100k queries/day).
- No custom domain needed to start: the Worker gets a free `https://grogu-mcp.<your-subdomain>.workers.dev`.
- `wrangler` (installed as a devDependency; `npx wrangler ...`). No Docker.
- The three Postgres databases must be **publicly reachable with SSL** (Hyperdrive connects to them).

## One-time setup

### 1. Register your workers.dev subdomain and set PUBLIC_URL
Pick a `workers.dev` subdomain once in the Cloudflare dashboard (Workers & Pages → your subdomain). Your
Worker URL will be `https://grogu-mcp.<your-subdomain>.workers.dev`. In `wrangler.jsonc`, set
`vars.PUBLIC_URL` to that exact URL (replace `YOUR-SUBDOMAIN`).

### 2. Create the three Hyperdrive configs and paste their ids
Each external Postgres gets one Hyperdrive config. Run (with your real connection strings):
```bash
npx wrangler hyperdrive create grogu-boba  --connection-string="postgres://…boba-fett…"
npx wrangler hyperdrive create grogu-grogu --connection-string="postgres://…grogu…" --caching-disabled
npx wrangler hyperdrive create grogu-canon --connection-string="postgres://…wan-kenobi…"
```
Each prints an `id`. Paste the three ids into the `hyperdrive` array in `wrangler.jsonc`
(`HYPERDRIVE_BOBA` = grogu-boba, `HYPERDRIVE_GROGU` = grogu-grogu, `HYPERDRIVE_CANON` = grogu-canon).

**Why `--caching-disabled` only on grogu-grogu:** Hyperdrive caches reads and does not invalidate them
after writes. The grogu app DB reads back what it just wrote (`savePortfolio` → `getPortfolio`), so it
must not cache. The two read-only DBs (catalog, canon) keep caching for speed.

### 3. Set the secrets
Only three secrets (the DB connection strings already live inside the Hyperdrive configs):
```bash
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put AUTH0_ISSUER
npx wrangler secret put AUTH0_AUDIENCE     # = https://grogu-mcp.<your-subdomain>.workers.dev/mcp
```
`AUTH_ENABLED` and `PUBLIC_URL` are non-secret `vars` in `wrangler.jsonc`.

### 4. First deploy
```bash
npm ci
npm run deploy      # = wrangler deploy
```

### 5. Point Auth0 at the stable URL
In Auth0, the **API identifier (audience)** must equal `https://grogu-mcp.<your-subdomain>.workers.dev/mcp`
(exactly `AUTH0_AUDIENCE`). Set once — the workers.dev URL is stable.

### 6. Connect from a host (Claude.ai, ChatGPT, Gemini)
Production runs in **no-login token mode** (`AUTH_MODE=token`), so OAuth is not used on any host.
Add a custom MCP connector at `https://grogu-mcp.<your-subdomain>.workers.dev/mcp?k=<token>`
(see below for the token). Steps 4–5 (Auth0) are only needed if you ever switch back to `AUTH_MODE=oauth`.

## No-login (token) mode — the production mode

`AUTH_MODE` is `token` in `wrangler.jsonc` `vars`: OAuth is dropped entirely — no login, no
"Sign-in expired", no Auth0 — and the same connector works on Claude.ai, ChatGPT and Gemini. Each
person gets a long random **account token** baked into their connector URL, which identifies their
account across all their chats (persistence is per account, not per chat). The raw token is never
stored — only a one-way `tok_<hash>` subject derived from it.

- **Hand out a token** (generate a long random one, ≥ 24 chars):
  ```bash
  node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
  ```
  Give the person a connector URL with it: `https://grogu-mcp.<subdomain>.workers.dev/mcp?k=<token>`
  (or they set an `X-Grogu-Token: <token>` header). Same token = same account; a new token = a new,
  isolated account, created on first use (no sign-up).
- **ChatGPT**: its connector rejects query strings in the server URL, so use the **path form**
  instead: `https://grogu-mcp.<subdomain>.workers.dev/mcp/<token>`. The server accepts the token
  from the path, the `?k=` query, or the `X-Grogu-Token` header — any one works. Claude.ai works
  with either the `?k=` or the path form.
- In this mode Auth0 is not used; `AUTH0_*` secrets and the OAuth metadata endpoint are ignored.
- **Security**: the token is a long-lived bearer in the URL. Treat the URL as a secret (it can land
  in logs or a shared chat); use HTTPS only; to revoke/rotate, issue a new token (the old account's
  data stays under the old `tok_` subject). This is a lower bar than OAuth's short-lived tokens —
  acceptable for low-friction access, but a deliberate tradeoff for sensitive data.

## Admin token provisioning + allowlist (`/admin`)

An admin-only UI at `/admin` mints per-person connector URLs tied to an identity
(nombre, apellidos, email, empresa) and stores them in the `access_tokens` table in
the **grogu** DB. It is fully separate from `/mcp` — Claude and ChatGPT never reach
it. The raw token is shown once and never stored (only its `tok_<hash>` subject).

- **Admins live in the database** (`cuentas` table), not in the environment. The login
  at `/admin` only validates against that table, so the console is always reachable but
  only a valid `admin` account gets in. From `/admin` you then create more admins and
  manage each investor's login access.
- **Create the first admin directly in the DB** (one time). Generate a password hash
  (PBKDF2, the format the Worker verifies) and insert the row yourself:
  ```bash
  npm run admin:hash -- 'your-strong-password'
  # -> pbkdf2$100000$<salt>$<hash>
  ```
  ```sql
  INSERT INTO cuentas (username, password_hash, rol)
  VALUES ('root', 'pbkdf2$100000$<salt>$<hash>', 'admin');
  ```
  The plaintext password is never stored; keep only the hash. To rotate it later, run
  the hash command again and `UPDATE cuentas SET password_hash = '...' WHERE username = 'root';`
  (or use "Resetear contraseña" from `/admin`).
- **Create the table**: `npm run migrate:grogu` (idempotent; adds `access_tokens` + `token_enc`).
- **Copy a token's URL later** (optional): set an encryption key so the admin list can
  copy the full `/mcp/<token>` URL for each access, not only at creation.
  ```bash
  npx wrangler secret put TOKEN_ENC_KEY
  ```
  Tokens are then stored AES-256-GCM-encrypted (the key lives only in the Worker, never
  in the DB, so a DB dump alone cannot reveal them). Without `TOKEN_ENC_KEY`, tokens stay
  hash-only and the list shows "no recuperable" — recover a lost URL by re-issuing.
  Rotating the key makes older tokens undecryptable (re-issue those).
- **Use it**: open `https://grogu-mcp.<subdomain>.workers.dev/admin`, log in with the
  secret, fill the form → it shows the connector URL once (`/mcp/<token>` path form,
  which also works on ChatGPT). Copy and send it over a secure channel. Deactivate a
  token from the list to revoke access.
- **Enforce the allowlist** (optional, flag-gated): set the non-secret var
  `TOKEN_REQUIRE_REGISTERED` to `true` in `wrangler.jsonc` `vars`. When on, `/mcp`
  rejects (401) any token not present and active in `access_tokens`. **Roll out in
  this order** so you don't lock out the URLs already handed out: deploy with it
  **off**, register everyone via `/admin`, then flip it on. Default is off.

## CI/CD (GitHub Actions)
Add two repository secrets (Settings → Secrets → Actions):
- `CLOUDFLARE_API_TOKEN` — a token from the "Edit Cloudflare Workers" template, scoped to your account.
- `CLOUDFLARE_ACCOUNT_ID` — your account id.

Every push to `main` runs **CI** (`.github/workflows/ci.yml`: build + Worker type-check + tests) and, on
success, **CD** (`.github/workflows/cd.yml`: `wrangler deploy`). PRs run CI only.

## Local development
`npm run dev` runs `wrangler dev` (the real Workers runtime, locally). Hyperdrive needs a local connection
string per binding, provided via env vars (kept out of the repo):
```bash
export WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_BOBA="postgres://…?sslmode=require"
export WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_GROGU="postgres://…?sslmode=require"
export WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_CANON="postgres://…?sslmode=require"
npm run dev
```

## Verify the critical path (first deploy)
The one thing that can't be validated offline is **egress to your Postgres via Hyperdrive**. After the
first deploy, tail the logs and exercise a tool that hits the DB:
```bash
npx wrangler tail
```
A successful `buscar_producto` / dashboard call means the Worker reached your databases. A connection
error there means the DB isn't reachable (re-check it's public + SSL) or a Hyperdrive id is wrong.

## Operational notes (Free plan)
- **No cold-start containers**: Workers start in ~5 ms. No Docker, no image build, no idle sleep.
- **Free limits**: 100,000 requests/day and 100,000 Hyperdrive queries/day. Fine for personal/light use.
- **⚠ CPU budget — 10 ms per request on Free**: network and DB waits do NOT count, so the dashboard and
  searches (I/O-bound) are safe. The **Excel download** (`descargar_excel`) is CPU-bound (xlsx-populate
  zips the workbook) and *may* exceed 10 ms, returning `Error 1102 — Worker exceeded resource limits`. If
  that happens, options: (a) lower the template/compression cost, or (b) the Workers Paid plan ($5/mo)
  raises the CPU limit to 30 s–5 min. This is the only part of grogu that might need the paid plan, and
  only if it actually trips the limit — confirm on first real use via `wrangler tail`.
- **Hyperdrive caching**: already handled — grogu-grogu is `--caching-disabled` for read-after-write.

## Custom domain (later)
When you own a Cloudflare zone: in `wrangler.jsonc` set `"workers_dev": false`, uncomment the `routes`
line with your hostname, update `PUBLIC_URL`, re-set `AUTH0_AUDIENCE` + the Auth0 identifier, and
`npm run deploy`.
