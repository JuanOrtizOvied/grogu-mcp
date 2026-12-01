# ODD feature: investment-manifesto

## Objective
Make grogu-mcp guide the user through two stages: FIRST build the portfolio, THEN (once a
portfolio exists) write an **investment manifesto** ("Mi Filosofía de Inversión"). Add the
onboarding that invites this flow, an MCP prompt that drives the manifesto process, and
per-user persistence of the resulting manifesto.

Source of the manifesto flow: user-provided `manifiesto_rapido_mcp.md` + `.json` (v1.1), a
4-step process (review what's known → ask only missing topics → question the portfolio →
write a 400-500 word, first-person, 5-section manifesto). Hard rules: use real portfolio
figures, never invent, flag contradictions without judging, **no product recommendations / no
financial advice**, close by asking what to adjust (v1.0, not final).

## Why
The MCP today has NO onboarding (`McpServer` built without `instructions`, buildServer.ts:99)
and NO prompts — it only exposes tools. The user wants the server to proactively invite the
portfolio-first → manifesto flow. The portfolio is already built via tools and persisted per
user (users/portfolios/portfolio_items). A manifesto fits the same per-user model. Scope chosen
by the user (2026-12-01): **persisted in the DB** (new table + save/get tools), not chat-only.

## Constraints / decisions
- **Persisted scope.** New `manifestos` table in grogu-schema.sql (idempotent, applied by
  `npm run migrate:grogu`). One current manifesto per user (UNIQUE(user_id, name='default')),
  `version` bumps on each save (revision counter; full history is a later option).
- **Onboarding via `instructions`.** Set the `McpServer` `instructions` string: portfolio-first,
  then invite the manifesto; restate the no-advice rule. This is what makes the server invite.
- **Manifesto flow via an MCP `prompt`** `crear_manifiesto` (SDK `registerPrompt`). Its message
  embeds the 4-step flow from the .md and tells Claude to use the saved portfolio (mi_portafolio)
  and save with guardar_manifiesto. Parameterless (or optional title arg).
- **Two tools**: `guardar_manifiesto` (input `{ titulo?, contenido }`, requires auth, upserts)
  and `mi_manifiesto` (input `{}`, returns the saved manifesto or "none yet"). Both go through
  `recordToolCall` like every other tool.
- **Persistence layer** mirrors portfolios.ts: `src/db/manifestos.ts` with `saveManifesto` /
  `getManifesto`, extend `PersistenceDeps` (userContext.ts), default-wire to `groguExecutor`
  (buildServer.ts) and real-wire to `HYPERDRIVE_GROGU` executor (worker.ts). grogu DB already
  runs `--caching-disabled` → read-after-write is safe for the manifesto too.
- Do NOT change existing tools, taxonomy, panel UI, auth, or the portfolio queries.
- TDD: STRICT (vitest). RED → GREEN → REFACTOR, observed, no invented evidence.
- Artifact language: English identifiers/comments/tests; tool/prompt/instructions user-facing
  copy in neutral Spanish (consistent with existing tools like mostrar_dashboard).
- Secrets/DB are the user's; the migration (`npm run migrate:grogu`) is run by the user.

## Authorized scope
Add the manifestos table + persistence module + two tools + one prompt + the server
instructions string, with tests. Do NOT touch unrelated tools, the dashboard, or auth logic.

## Tasks
- [x] **T1 — DB layer** (delegated writer, TDD). DONE. RED→GREEN observed; 8 tests in
      `src/db/manifestos.test.ts` green; full suite 142 tests (25 files) green; build OK. Table
      `manifestos` added to grogu-schema.sql (idempotent) + `idx_manifestos_user`; module exports
      `saveManifesto`/`getManifesto` mirroring portfolios.ts. Add `manifestos` table (+ index) to
      `src/db/grogu-schema.sql` (idempotent). Add `src/db/manifestos.ts` exporting
      `saveManifesto(exec, userId, { titulo, contenido, metadata? }, name='default')` (upsert,
      ON CONFLICT bump version, returns `{ manifestoId, version }`) and
      `getManifesto(exec, userId, name='default')` (returns `{ titulo, contenido, version,
      updatedAt } | null`), mirroring `src/db/portfolios.ts`. Tests in
      `src/db/manifestos.test.ts` with a fake executor (mirror portfolios.test.ts): validates
      userId/contenido required, upsert SQL shape, version bump on second save, null when none.
      Checks: `npm test` green; `npm run build`.
- [x] **T2 — Tools + prompt + onboarding** (delegated writer, TDD). DONE. RED→GREEN observed
      (getInstructions undefined → set); buildServer.test.ts 27 green; full suite 147 tests (25
      files) green; build + typecheck:worker OK. Registered `guardar_manifiesto`/`mi_manifiesto`
      tools, `crear_manifiesto` prompt, server `instructions`; PersistenceDeps extended and wired
      in buildServer.ts (groguExecutor) + worker.ts (grogu Hyperdrive executor). Extend `PersistenceDeps`
      (userContext.ts) with `saveManifesto`/`getManifesto`. Default-wire in buildServer.ts to
      `groguExecutor`; real-wire in worker.ts to the grogu Hyperdrive executor. Register tools
      `guardar_manifiesto` + `mi_manifiesto`, the `crear_manifiesto` prompt (registerPrompt),
      and pass `{ instructions }` to the `McpServer` constructor. Tests extend
      `src/mcp/buildServer.test.ts` (in-memory Client): both tools listed + callable with an
      injected fake persistence; `crear_manifiesto` listed via `listPrompts` and returns a
      message via `getPrompt`; server exposes `instructions` (assert via client after connect).
      Checks: `npm test` green; `npm run build`; `npm run typecheck:worker`.

## Acceptance criteria
- `npm run build`, `npm test`, `npm run typecheck:worker` all pass.
- `manifestos` table is idempotent and applied by the existing `migrate:grogu` script.
- Server now ships `instructions` (portfolio-first → manifesto, no-advice rule), a
  `crear_manifiesto` prompt, and `guardar_manifiesto` / `mi_manifiesto` tools.
- No regression in existing tools/panel/auth (existing suite stays green).
- Unvalidated offline (user, on deploy): the manifesto round-trips against the real grogu DB.

## Route / evidence
Parent-built, delegating TDD writers for T1 and T2 (sonnet). Work-unit commit per task on the
feature branch `feat/investment-manifesto` (branched from main). Delivery: ask-on-risk; forecast
~250-400 authored lines (two small modules + tool/prompt wiring + tests). TDD strict, vitest.

## Progress
- DONE (2026-12-01). T1 f3f6daa (manifestos table + persistence layer, 8 tests). T2 (this commit:
  tools + prompt + instructions + wiring). Final: `npm run build` clean, `npm run typecheck:worker`
  clean, full suite 147 tests (25 files) green. Branch `feat/investment-manifesto`.
- User one-time step: run `npm run migrate:grogu` once to create the `manifestos` table in the
  grogu DB (idempotent). Then the manifesto round-trips against the real DB on deploy.
- Branch `feat/investment-manifesto` created from main (2026-12-01).
- Map (Explore agent): no `instructions`/prompts today; portfolio built via tools and persisted
  per user; `manifiesto` concept did not exist. Patterns to mirror: portfolios.ts (persistence),
  buildServer.ts (tool/prompt registration), userContext.ts (PersistenceDeps + recordToolCall).
