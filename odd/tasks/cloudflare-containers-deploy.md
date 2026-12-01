# ODD feature: cloudflare-containers-deploy

> SUPERSEDED (2026-11-30) by [[cloudflare-workers-migration]]. grogu now runs on Cloudflare **Workers
> (Free, $0)** via the SDK's Web-standard transport + Hyperdrive — no Containers, no Workers Paid, no
> Docker. The Container path (this doc, Dockerfile, worker.ts DO, wrangler containers config) was removed.
> Kept for history as the paid fallback if the Workers CPU budget ever proves insufficient.

## Objective
Run grogu-mcp ON Cloudflare (not behind a tunnel, not on a separate host, no AWS) with CI/CD on GitHub
Actions. The Node/Express/pg server runs unchanged inside a Cloudflare Container fronted by a Worker;
Cloudflare manages env/secrets and serves a native HTTPS URL.

## Decisions (user, 2026-11-29)
- The user's real intent was "run on Cloudflare", not cloudflared (a tunnel). Supersedes the host +
  cloudflared + env-on-host plan in [[production-deploy]] (now abandoned; DEPLOY.md + deploy/ replaced).
- Cloudflare Containers (runs the Docker image; Express + `pg` TCP + readFileSync all work) — NOT Workers
  (would need a pg/Express/fs rewrite).
- DBs are public + SSL (no IP allowlist), so the container's outbound TCP (`enableInternet: true`) reaches
  them. This was the make-or-break; Cloudflare has no documented static egress IP.

## Architecture
Claude -> Worker (src/worker.ts) -> Durable Object (SQLite) -> Container (Dockerfile: node dist/server.js)
-> `pg` over TCP -> external Postgres. The Worker forwards every request to the container on port 8080 and
injects env/secrets via `ctx.container.start({ enableInternet: true, env })`.

## What was built
- `src/server.ts`: bind host is now `HOST` env (0.0.0.0 in the container) + a `/health` route for the
  Worker readiness poll. (Only app-code change; still runs locally with `npm run dev`.)
- `src/worker.ts`: Worker + `GroguContainer extends DurableObject` using the raw `ctx.container` API
  (start/getTcpPort/setInactivityTimeout). Excluded from the Node tsc build (tsconfig exclude).
- `Dockerfile` (multi-stage, node:20-slim, linux/amd64) + `.dockerignore`.
- `wrangler.jsonc`: containers + durable_objects + `migrations.new_sqlite_classes` + vars. Secrets via
  `wrangler secret put`.
- `tsconfig.worker.json` + `@cloudflare/workers-types` + `wrangler` devDeps + scripts (deploy, cf-typegen,
  typecheck:worker). `worker-configuration.d.ts` is generated (gitignored).
- CI (`.github/workflows/ci.yml`): build + `typecheck:worker` + test. CD (`.github/workflows/cd.yml`):
  `wrangler deploy` via `cloudflare/wrangler-action@v4`, gated on CI success on main
  (`workflow_run`). Needs `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` repo secrets.
- `DEPLOY.md` rewritten for Cloudflare.

## Verification
- [x] `npm run build` (worker.ts excluded from dist), 119 tests pass.
- [x] `npm run typecheck:worker` clean against real Cloudflare types (container API used correctly).
- [x] `npx wrangler deploy --dry-run` valid: config accepted, worker bundled, AND the full Docker image
      built successfully.
- Pending (user, needs their Cloudflare account): Workers Paid, a zone, set the route + secrets, first
  `wrangler deploy`, then `wrangler tail` to confirm the container reaches the Postgres DBs over TCP.

## Route
Parent-built (Cloudflare-specific integration needing iterative local validation with wrangler/docker).
