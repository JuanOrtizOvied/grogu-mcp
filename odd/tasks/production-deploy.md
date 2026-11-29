# ODD feature: production-deploy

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
- [ ] B1: `.env.example` listing every var above with placeholders and short comments.
- [ ] B2: cloudflared named tunnel — `deploy/cloudflared/config.yml` (ingress -> http://localhost:PORT)
      + the `cloudflared tunnel login/create/route dns/run` commands + a systemd unit for the tunnel.
      Stable hostname on a Cloudflare zone the user owns.
- [ ] B3: a systemd unit for the app (`node dist/server.js`) with an EnvironmentFile, and the
      `DEPLOY.md` runbook: build, env file, run app + tunnel as services, AUTH_ENABLED=true,
      PUBLIC_URL=<stable>, and update the Auth0 API identifier (audience) to `<stable>/mcp`.
      Include a short "run from your Mac for a first validation" note (same tunnel, `npm start`).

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
- Part B: pending.
