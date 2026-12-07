# Feature: purge-stored-montos

## Objective
One-off migration that removes montos already stored in the grogu production DB
(follow-up to [[no-store-montos]]). The user runs it; we never touch prod.

## Problem
Rows written before no-store-montos still contain amounts in three places:
1. `portfolio_items.monto` column.
2. `portfolio_items.metadata` JSON (the `a` field).
3. `interactions.args` JSON (historical `posiciones[].a` / `.monto`).

## Approach
TS migration with an injectable `QueryExecutor` (testable with a fake exec,
matching the repo's db test style), reusing the already-tested weight formula
and `sanitizeArgs`. NOT raw SQL — so the transformation is unit-tested.

- `purgePortfolioMontos(exec)`: per portfolio, compute each item's weight (%)
  from its existing amount (metadata.a ?? monto), then UPDATE the row to
  monto=NULL and metadata = (position without `a`) + `peso`. Idempotent: rows
  already purged (no `a`, monto null) are skipped.
- `purgeInteractionMontos(exec)`: for interactions whose args carry a
  `posiciones` array still holding `a`/`monto`, re-run `sanitizeArgs` and UPDATE.
- `purgeAllMontos(exec)`: runs both, returns counts.
- Runner `src/db/purge-montos.ts`: acquires one grogu client, wraps BEGIN/COMMIT
  (ROLLBACK on error) for atomicity; npm script `purge:montos`.
- Extract the single-source weight formula `relativeWeight(a,total)` in
  userContext.ts and reuse it in mapPositionsToItems + the migration.

## Tasks
- [x] T1 — relativeWeight extraction + purgeMontos.ts (3 fns) + runner + npm script + tests. (commit pending)

## Verification
- 251 tests green (5 new in purgeMontos.test.ts, fake-exec); tsc main+worker clean.
- Not run against prod (user's action): `npm run purge:montos` with GROGU_DATABASE_URL.
  Recommend backing up / running on a copy first; it is idempotent and atomic.

## Checks
- `npm test` (fake-exec unit tests), `tsc -p tsconfig.json`, `tsc -p tsconfig.worker.json`.
- Real run is the user's, against prod, via `npm run purge:montos` (needs GROGU_DATABASE_URL).

## Delivery
`ask-on-risk`. Branch `feat/purge-stored-montos`. TDD: enabled (vitest).

## Progress log
- 2026-12-07: feature doc created; follow-up to no-store-montos.
