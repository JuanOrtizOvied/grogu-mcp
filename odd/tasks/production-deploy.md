# ODD feature: production-deploy

> SUPERSEDED (2026-11-29) by [[cloudflare-containers-deploy]]. The user's real intent was to run ON
> Cloudflare, not behind a tunnel. This host + cloudflared + env-on-host plan was abandoned; DEPLOY.md and
> deploy/ were replaced. Kept for history (the AWS Secrets Manager and tunnel exploration).

## Objective
Take grogu-mcp to production on a HOST, exposed at a STABLE public URL via a named cloudflared tunnel,
with environment variables living ON THE HOST (no AWS, no Cloudflare-managed env). The stable URL is
what makes Auth0 work (the API audience binds to PUBLIC_URL; the ephemeral trycloudflare quick tunnel
changes URL each restart and breaks auth).

## Decisions (user, 2026-11-29)
- cloudflared is a TUNNEL, not a compute platform and not an env-var store. The app runs on a host; the
  tunnel only forwards HTTP to it at a stable hostname.
- Host + cloudflared. Env vars live on the host (a `.env` file that dotenv loads, or a systemd
  EnvironmentFile). NO AWS Secrets Manager. NO Cloudflare-managed env (that would require running the app
  on Cloudflare Workers/Containers, which the pg-TCP + Express + readFileSync stack can't do without a
  rewrite / a different deploy model).
- Part A (AWS Secrets Manager loader + async main refactor) was implemented then REVERTED after this
  decision: env on the host needs no async secret load (dotenv/systemd provide env synchronously at
  start). server.ts is back to its original form; `@aws-sdk/client-secrets-manager` removed.

## Env vars the host must provide
Secrets: DATABASE_URL, GROGU_DATABASE_URL, WAN_KENOBI_DATABASE_URL, OPENAI_API_KEY, AUTH0_ISSUER,
AUTH0_AUDIENCE. Config: PORT (default 3000), AUTH_ENABLED=true (prod), PUBLIC_URL=<stable tunnel URL>.
Note: AUTH0_AUDIENCE and the Auth0 API identifier must equal `${PUBLIC_URL}/mcp`.

## Part B — ops (config + docs; user runs the commands with their own Cloudflare account)
- [x] B1: env template embedded in DEPLOY.md (a `.env.example` file is blocked by the agent's `.env*`
      permission rule; the template lives in the runbook instead, placeholders + comments).
- [x] B2: cloudflared named tunnel — `deploy/cloudflared/config.yml` (ingress -> http://localhost:3000)
      + login/create/route dns commands + `deploy/systemd/grogu-cloudflared.service`.
- [x] B3: `deploy/systemd/grogu-mcp.service` (node dist/server.js + EnvironmentFile) and `DEPLOY.md`
      runbook: build, env file, tunnel, run both as services, AUTH_ENABLED=true, PUBLIC_URL=<stable>,
      Auth0 audience = `<stable>/mcp`, plus a Mac/local validation note.

## Part C — CI/CD (GitHub Actions)
- [x] C1: `.github/workflows/ci.yml` — on push to main + PRs: Node 20, `npm ci`, `npm run build`,
      `npm test`. Live DB/OpenAI tests self-skip (describe.skip) without their env vars, so CI needs no
      secrets.
- [ ] C2: `.github/workflows/cd.yml` — deploy on merge to main. Mechanism PENDING user decision: the
      prod host sits behind the cloudflared tunnel (no public SSH by default). Options: (A) a self-hosted
      GitHub Actions runner ON the host (job runs locally: pull/build/restart; no inbound access needed);
      (B) SSH from a GitHub-hosted runner THROUGH Cloudflare Access (`cloudflared access ssh` + a
      Cloudflare service token in GitHub Secrets). Default: prod secrets stay in the host env file, not in
      GitHub (GitHub only triggers build+restart).

## Prerequisite (user)
A domain on Cloudflare (a zone) to host the stable hostname, e.g. `grogu.<yourdomain>.com`. A named
tunnel routes DNS on that zone; the quick trycloudflare tunnel can't give a stable name.

## Verification
- `npm run build` + `npm test` (unchanged by Part B — docs/config only).
- Manual (user): app running with AUTH_ENABLED=true behind the named tunnel; Claude connector completes
  OAuth against the stable PUBLIC_URL; dashboard + Excel work.

## Route
Part B: parent writes docs/config (no app code change). Host target: Linux + systemd (prod), with a
Mac/local note. External commands run by the user against their Cloudflare account.

## Progress / Evidence
- Part A (AWS Secrets Manager) implemented in f3a22c7 then reverted per the env-on-host decision
  (server.ts restored, aws-sdk removed, 119 tests green).
- Part B: DONE — DEPLOY.md runbook + deploy/cloudflared/config.yml + deploy/systemd/{grogu-mcp,
  grogu-cloudflared}.service. No app code change. Pending (user): own a Cloudflare zone, run the tunnel
  create/route commands, fill the env file, set Auth0 audience to the stable URL, start services.
