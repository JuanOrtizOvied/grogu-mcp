# Feature: dashboard-version-banner

## Objective
Tell the user, inside an already-open dashboard, that a newer version of the
panel has been deployed, so they can reopen it (re-request the portfolio or a
new chat) and load it.

## Problem
The dashboard is an MCP App served at a content-addressed URI
(`ui://grogu/dashboard-<hash>`). The host caches that `resourceUri` in
`tools/list` when the chat connects, so after a redeploy an open session keeps
rendering the OLD HTML; only a new session gets the new one. The user has no
signal that what they see is stale.

## Key insight / limit
- Tool CALLS hit the live (new) Worker; only `tools/list` metadata + resource
  content are cached. So a `version_dashboard` tool returns the CURRENT deploy's
  version, while the running panel carries the version it was built with.
- Within the same session we CANNOT force the host to re-fetch the new
  `resourceUri`. Re-calling `mostrar_dashboard` re-renders the SAME cached HTML.
  So the banner is informative: it tells the user to reopen.

## Decisions
- Version = the panel's content hash (`sha1(panel.html)[0:10]`), single source
  in `panel.ts` (`dashboardVersion()`), reused by `buildServer` for
  `DASHBOARD_UI` and `DASHBOARD_VERSION`.
- `buildMcpAppHtml` injects `window.__SABBI_DASHBOARD_VERSION__` (the baked
  version). This does NOT change the panel hash (hash is of raw panel.html).
- New tool `version_dashboard` returns `{ version }` (no auth).
- panel.html: on app start, if `__sabbiApp` + baked version exist, call
  `version_dashboard`; if the live version differs, show an update banner with a
  dismiss. Message: reopen / re-request the portfolio. Guarded so preview (no
  app) is a no-op.
- Button action (user choice): INFORMATIVE — guide to re-request the portfolio;
  no live hot-swap.

## Scope
- `src/ui/panel.ts`: `dashboardVersion()` + inject global in `buildMcpAppHtml`.
- `src/mcp/buildServer.ts`: `DASHBOARD_VERSION`, build `DASHBOARD_UI` from it,
  register `version_dashboard`.
- `src/ui/panel.html`: banner markup + style + version-check logic + dismiss;
  regenerate `panelHtml.generated.ts` via `npm run assets`.
- Tests: tool returns version == `dashboardVersion()`; injection present;
  bundle contains banner + check wiring.

## Out of scope
- Live hot-swap of the panel HTML; auto-reopening a chat; manifesto banner.

## Constraints
- TDD ENABLED (vitest). Checks per task: `npm test` + tsc (main + worker).

## Tasks
- [x] T1 — version plumbing: dashboardVersion(), inject global, version_dashboard tool (RED 3→GREEN, 172 pass, tsc main+worker OK)
- [x] T2 — banner UI in panel.html + regen bundle (RED 2→GREEN, 174 pass, tsc main+worker OK). Banner injected by JS, dismissible, no-op in preview.

## Acceptance criteria
- `version_dashboard` returns `{ version }` equal to `dashboardVersion()`.
- `buildMcpAppHtml()` injects `window.__SABBI_DASHBOARD_VERSION__` = that version.
- Panel bundle contains the banner element and a version check that calls
  `version_dashboard` and shows the banner on mismatch, no-op without `app`.
- `npm test` + tsc green.

## Delivery
`ask-on-risk`. Commits per task on branch `feat/dashboard-version-banner`.

## Progress log
- 2026-12-02: feature doc created; button = informative (user choice). Next: T1 (RED).
- 2026-12-02: T1 (8aef968) + T2 done. 174 tests + tsc main/worker green. Acceptance met. Deploy = push (user decision); no DB change.
