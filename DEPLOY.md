# Deploying grogu-mcp to Cloudflare

grogu-mcp runs **on Cloudflare**: a Worker (`src/worker.ts`) fronts a **Cloudflare Container** that runs
the Node/Express server unchanged (`node dist/server.js`). Cloudflare manages the env/secrets and serves
a native HTTPS URL. No tunnel, no separate host, no AWS.

```
Claude  ──HTTPS──►  Worker (src/worker.ts)  ──►  Durable Object  ──►  Container (Dockerfile: node dist/server.js)
                                                                              └─ pg over TCP ─► your Postgres (public + SSL)
```

CI/CD is GitHub Actions: **CI** builds, type-checks the Worker and runs tests; **CD** runs `wrangler deploy`
(builds the container image on an amd64 runner and deploys the Worker + Container) after CI passes on `main`.

## Prerequisites
- A Cloudflare account on the **Workers Paid plan** ($5/mo — required for Containers).
- No custom domain needed to start: the Worker gets a free `*.workers.dev` URL
  (`https://grogu-mcp.<your-subdomain>.workers.dev`). A custom domain can be added later (see the end).
- `wrangler` (installed as a devDependency; `npx wrangler ...`).
- Docker available wherever the image is built (GitHub Actions `ubuntu-latest` has it; the image must be
  **linux/amd64**, which is why production deploys run from CI, not from an arm64 Mac).

## One-time setup

### 1. Register your workers.dev subdomain and set PUBLIC_URL
If you haven't picked a `workers.dev` subdomain yet, choose one once in the Cloudflare dashboard
(Workers & Pages → your subdomain). Your Worker's URL will be `https://grogu-mcp.<your-subdomain>.workers.dev`.

In `wrangler.jsonc`, set `vars.PUBLIC_URL` to that exact URL (replace `YOUR-SUBDOMAIN`). The first
`wrangler deploy` also prints the live URL, so you can deploy once, copy it, set `PUBLIC_URL`, and deploy
again.

### 2. Authenticate wrangler and set the secrets
Secrets live in Cloudflare (not in the repo, not in `vars`). Set each once:
```bash
npx wrangler login          # or use CLOUDFLARE_API_TOKEN
npx wrangler secret put DATABASE_URL
npx wrangler secret put GROGU_DATABASE_URL
npx wrangler secret put WAN_KENOBI_DATABASE_URL
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put AUTH0_ISSUER
npx wrangler secret put AUTH0_AUDIENCE     # = https://grogu-mcp.<your-subdomain>.workers.dev/mcp
```
`PORT`, `HOST`, `AUTH_ENABLED` and `PUBLIC_URL` are injected into the container by the Worker
(`src/worker.ts`); you don't set them as secrets.

### 3. First deploy
```bash
npm ci
npm run deploy      # = wrangler deploy  (builds the image, deploys Worker + Container)
```
The first deploy can take a few minutes while the image is pushed and the container rolls out.

### 4. Point Auth0 at the stable URL
In Auth0, the **API identifier (audience)** must equal `https://grogu-mcp.<your-subdomain>.workers.dev/mcp`
(exactly `AUTH0_AUDIENCE`). The `workers.dev` URL is stable, so you set this once.

### 5. Connect from Claude
Add a custom MCP connector at `https://grogu-mcp.<your-subdomain>.workers.dev/mcp`. OAuth (DCR) runs
against `PUBLIC_URL`.

## CI/CD (GitHub Actions)
Add two repository secrets (Settings → Secrets → Actions):
- `CLOUDFLARE_API_TOKEN` — a token from the "Edit Cloudflare Workers" template, scoped to your account.
- `CLOUDFLARE_ACCOUNT_ID` — your account id.

Then every push to `main` runs **CI** (`.github/workflows/ci.yml`: build + Worker type-check + tests) and,
on success, **CD** (`.github/workflows/cd.yml`: `wrangler deploy`). PRs run CI only.

## Verify the critical path (first deploy)
The one thing that can't be validated offline is **egress to your Postgres**. After the first deploy, tail
the logs and exercise a tool that hits the DB:
```bash
npx wrangler tail
```
A successful `buscar_producto` / dashboard call means the container reached your databases over TCP. A
connection error there means the DB isn't reachable (re-check it's public + SSL, not IP-allowlisted).

## Operational notes
- **Cold starts**: the container sleeps ~10 min after it goes idle (`setInactivityTimeout` in `worker.ts`);
  the next request pays a ~1-3s cold start. Raise the timeout to keep it warmer (max 6h) at higher cost.
- **Ephemeral disk**: container disk resets on restart. All durable state already lives in your Postgres
  (users, portfolios, interactions), so this is fine.
- **Billing**: Workers Paid + per-10ms active time + egress (1 TB/mo free in NA/EU, then $0.025/GB).
- **Rollouts aren't atomic**: a new Worker can be live briefly before the new container finishes rolling out.

## Later: switch to a custom domain
When you own a Cloudflare zone, point a hostname (e.g. `mcp.yourdomain.com`) at the Worker:
1. In `wrangler.jsonc`, set `"workers_dev": false` and uncomment the `routes` line with your hostname.
2. Update `vars.PUBLIC_URL` to `https://mcp.yourdomain.com`.
3. Re-set the `AUTH0_AUDIENCE` secret and the Auth0 API identifier to `https://mcp.yourdomain.com/mcp`.
4. `npm run deploy` and update the Claude connector URL.

## Local development (unchanged)
`npm run dev` still runs the server directly with `.env`; the Cloudflare layer is only for production.
