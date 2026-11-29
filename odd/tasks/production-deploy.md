# ODD feature: production-deploy

## Objective
Prepare grogu-mcp for production: load secrets from AWS Secrets Manager (instead of a local .env on
the server) and expose the server on a STABLE public URL via a named cloudflared tunnel.

## Decisions (user, 2026-11-29)
- Architecture: the app runs on a HOST and cloudflared exposes it at a stable Cloudflare hostname
  (NOT running on Cloudflare Workers/Containers; the stack uses pg TCP + Express + readFileSync, which
  Workers can't run without a rewrite). cloudflared is a tunnel, not a compute platform.
- Secrets: AWS Secrets Manager, one JSON secret with all keys; loaded into process.env at startup.
- Host: TBD (EC2 / own Linux VM / Docker / Mac) — affects Part B runbook only, not the code.

## Secrets to move (from current process.env usage)
DATABASE_URL, GROGU_DATABASE_URL, WAN_KENOBI_DATABASE_URL, OPENAI_API_KEY, AUTH0_ISSUER, AUTH0_AUDIENCE.
Non-secret config (stays as env/systemd): PORT, AUTH_ENABLED, PUBLIC_URL, AWS_REGION, AWS_SECRETS_ID.

## Part A — code (runtime-agnostic)
- [x] A1: `src/config/secrets.ts` `loadSecrets(deps?)` + test; refactor `src/server.ts` to async main();
      add `@aws-sdk/client-secrets-manager`. Delegated writer (sonnet, TDD, RED->GREEN). Spot-check:
      build clean, 125 tests, and a real startup smoke test (PORT=3099 node dist/server.js -> logs
      ready + 405 on GET /mcp). Committed.
  - loadSecrets: gated by `process.env.AWS_SECRETS_ID`. If absent -> no-op (dev relies on .env).
    If present -> fetch the secret JSON, parse, and for each key set `process.env[k]` ONLY when
    currently undefined (explicit env/.env wins; lets you override a secret for debugging). Null values
    skipped. Fetch is injectable (deps.fetchSecret) for tests; default dynamically imports the AWS SDK
    and uses GetSecretValueCommand (region from AWS_REGION or SDK default chain). A fetch/parse error
    when AWS_SECRETS_ID IS set must PROPAGATE (fail fast) so the host's supervisor restarts/alerts.
  - server.ts: `await loadSecrets()` FIRST inside `main()`, THEN read PORT/AUTH_ENABLED/PUBLIC_URL and
    build the app + listen (today those consts are read at import, before any async load). Keep
    `import 'dotenv/config'` for local dev. `main().catch(err => { console.error(err); process.exit(1) })`.

## Part B — ops (config + commands; user runs them with their own AWS/Cloudflare credentials)
- [ ] B1: `deploy/cloudflared/config.yml` (named tunnel -> localhost:PORT) + systemd unit + the
      `cloudflared tunnel create / route dns / run` commands. Stable hostname.
- [ ] B2: AWS secret: `aws secretsmanager create-secret` with the JSON structure + a minimal IAM policy
      (secretsmanager:GetSecretValue on that secret ARN). Host-specific auth note.
- [ ] B3: `DEPLOY.md` runbook: build, secret, tunnel, run (systemd/docker), AUTH_ENABLED=true,
      PUBLIC_URL = stable URL, and update Auth0 API identifier (audience) = `<stable>/mcp`.

## Verification
- `npm run build` + `npm test`. loadSecrets unit tests. Manual: start with AWS_SECRETS_ID set against a
  test secret and confirm env is populated; then full e2e through the named tunnel.

## Route
Part A: delegated-direct, one writer, TDD strict, model sonnet. Part B: parent writes docs/config.

## Progress / Evidence
- (starting Part A)
