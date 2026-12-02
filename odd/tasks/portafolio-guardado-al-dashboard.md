# Feature: portafolio-guardado-al-dashboard

## Objective
Let the user re-open their saved portfolio in the dashboard without re-pasting
positions. "Muéstrame mi portafolio" should just work.

## Problem
Saving stores the full position object in `portfolio_items.metadata`
(`userContext.ts`: `metadata: p`), so the detail (clase, geografía, liquidez…)
is NOT lost. But:
- `mi_portafolio` returns DB-shaped rows (`producto/monto/custodio` + opaque
  `metadata`) and a text that is only a count. The model doesn't dig into
  `metadata`, concludes it lacks the required fields, and asks the user to re-paste.
- `mostrar_dashboard` requires `posiciones` (`.min(1)`), with no path to render
  the saved portfolio. There is no round-trip saved → dashboard.

## Decisions
- Reconstruct full positions from `metadata` via a shared helper `itemsToPosiciones`.
- `mi_portafolio` also returns a ready-to-use `posiciones` array.
- `mostrar_dashboard` makes `posiciones` optional; when omitted, it loads the
  authenticated user's saved portfolio and renders it.

## Scope
- `userContext.ts`: `itemsToPosiciones(items) -> Posicion[]` (skip items whose
  metadata lacks the dashboard-required fields n, c, a, g, liq).
- `buildServer.ts`: `mi_portafolio` returns `posiciones`; `mostrar_dashboard`
  `posiciones` optional + saved-portfolio fallback (no re-save when loaded).
- Tests: helper unit tests; MCP-level schema/anonymous tests.

## Out of scope
- Multiple named portfolios; editing saved positions; auth-path MCP tests
  (no auth injection in the test harness — covered at the helper level).

## Constraints
- TDD ENABLED, runner vitest. Checks per task: `npm test` + `tsc`.

## Tasks
- [x] T1 — `itemsToPosiciones` helper + `mi_portafolio` returns posiciones (TDD; RED 4→GREEN, tsc OK)
- [ ] T2 — `mostrar_dashboard` optional posiciones + saved fallback.

## Acceptance criteria
- `itemsToPosiciones` maps valid metadata to positions and skips invalid ones.
- `mi_portafolio` structuredContent includes `posiciones`.
- `mostrar_dashboard` accepts an empty/omitted `posiciones` without error and,
  for an authed user with a saved portfolio, renders it.
- `npm test` + `tsc` green.

## Delivery
`ask-on-risk`. Commits per task on branch `feat/portafolio-guardado-al-dashboard`.

## Progress log
- 2026-12-02: feature doc created. Next: T1 (RED first).
