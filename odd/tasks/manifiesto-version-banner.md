# Feature: manifiesto-version-banner

## Objective
Mirror the dashboard update banner on the manifesto MCP App: when a newer panel
is deployed, tell the user (in an already-open manifesto) to reopen it.

## Problem
Same staleness as the dashboard: the manifesto is an MCP App served at a
content-addressed URI (`ui://grogu/manifiesto-<hash>`), cached in `tools/list`
at connect. After a redeploy an open session keeps the old HTML. Tool CALLS hit
the live Worker, so a `version_manifiesto` tool can report the current version
for the panel to compare against its baked one.

## Decisions (mirror of dashboard-version-banner)
- Version = `sha1(manifiesto.html)[0:10]`, single source in `manifiesto.ts`
  (`manifiestoVersion()`), reused by `buildServer` for `MANIFESTO_UI` and
  `MANIFESTO_VERSION`.
- `buildManifiestoAppHtml` injects `window.__SABBI_MANIFIESTO_VERSION__`.
- New tool `version_manifiesto` returns `{ version }` (no auth).
- manifiesto.html: on load, if `__manifiestoApp` + baked version exist, call
  `version_manifiesto`; show a dismissible banner on mismatch. No-op in preview.
- Button is INFORMATIVE (same product choice as the dashboard): reopen / ask
  Grogu to show the manifesto again. No live hot-swap.

## Scope
- `src/ui/manifiesto.ts`: `manifiestoVersion()` + inject global.
- `src/mcp/buildServer.ts`: `MANIFESTO_VERSION`, build `MANIFESTO_UI` from it,
  register `version_manifiesto`.
- `src/ui/manifiesto.html`: banner + version check + dismiss; regen bundle.
- Tests: tool returns version == `manifiestoVersion()`; injection present;
  bundle contains banner + check wiring.

## Out of scope
- Live hot-swap; auto-reopen; any dashboard change.

## Constraints
- TDD ENABLED (vitest). Checks per task: `npm test` + tsc (main + worker).

## Tasks
- [x] T1 — version plumbing: manifiestoVersion(), inject global, version_manifiesto tool (RED 3→GREEN, 178 pass, tsc main+worker OK)
- [x] T2 — banner UI in manifiesto.html + regen bundle (RED 2→GREEN, 180 pass, tsc main+worker OK). JS-injected, dismissible, no-op in preview.

## Acceptance criteria
- `version_manifiesto` returns `{ version }` == `manifiestoVersion()`.
- `buildManifiestoAppHtml()` injects `window.__SABBI_MANIFIESTO_VERSION__`.
- Manifesto bundle contains the banner element + a version check calling
  `version_manifiesto`, no-op without `app`.
- `npm test` + tsc green.

## Delivery
`ask-on-risk`. Commits per task on branch `feat/manifiesto-version-banner`.

## Progress log
- 2026-12-02: feature doc created (mirror of dashboard-version-banner). Next: T1 (RED).
- 2026-12-02: T1 (ab3a1ca) + T2 done. 180 tests + tsc main/worker green. Mirror of dashboard banner. No DB change. Deploy = push (user decision).
