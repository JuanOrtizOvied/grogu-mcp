# ODD feature: panel-returns-from-series

## Objective
Make the dashboard's annual return authoritative: source it from Boba Fett's
`catalog_product_series` (the system of record), not from whatever Claude passes.
Chosen approach (user decision 2026-11-29): the SERVER fetches it from the DB.

## Problem / root cause (diagnosed 2026-11-29)
- `catalog_product_series` stores `return_min`/`return_max` as FRACTIONS (e.g. 0.10–0.12 = 10%–12%),
  joined to `catalog_product` by `product_code = catalog_product.code`. 557 rows.
- In the persisted positions, `cod` is NULL (Claude does not pass the product code) and `ret`
  arrives as `[12, 15]` (already ×100). The panel's `fp()` multiplies by 100 again → "1200%".
- Because `cod` is null, there is no direct join key; positions must be matched to
  `catalog_product` by NAME (trigram, like `buscar_producto`) to reach the series return.

## Scope / constraints
- Server-side enrichment in `mostrar_dashboard`: override each position's `ret` with the DB value
  (a fraction, so the panel's `fp()` renders it correctly as a percentage) when a high-confidence
  name match exists; otherwise keep what Claude sent.
- Best-effort: a missing/broken catalog DB must NEVER break the dashboard (try/catch per position).
- Only the return is in scope now (not ter/min from series — follow-up).
- TDD strict: RED before GREEN, runner `npx vitest run`.
- Artifact language: English (code, comments, tests).

## Data (verified via introspection)
- `catalog_product_series(product_code text, series text, management_fee_ter numeric,
  flows_min, flows_max, return_min numeric, return_max numeric, is_deleted bool, ...)`.
- `catalog_product(code text, name text, is_deleted bool, ...)`.
- Returns are FRACTIONS (0.10, 0.12). A product may have >1 series; take the overall range
  `min(return_min) .. max(return_max)` across its non-deleted series.

## Tasks (TDD)
- [x] T1 + T2 (delegated writer, sonnet; RED observed before GREEN; build clean; 104 tests pass).
- [x] T1: `src/db/seriesReturns.ts` + `src/db/seriesReturns.test.ts` — `getSeriesReturnByName(exec, name, umbral=0.5)`:
      one SQL that ranks `catalog_product` by bidirectional `word_similarity(unaccent(lower(...)))` to the
      name, takes the best, joins its non-deleted series, returns `{ return_min, return_max, score }` as the
      `min/max` range; returns `null` when best score < umbral or the product has no series. Unit test with a
      fake executor (no DB): asserts the SQL params, the threshold gate, and the null paths.
- [x] T2: wire into `mostrar_dashboard` (`src/mcp/buildServer.ts`): add a `getSeriesReturn?: (name) =>
      Promise<SeriesReturn|null>` dep defaulting to `(n) => getSeriesReturnByName(poolExecutor, n)`; in the
      handler, before `buildPortfolioView`, enrich each position best-effort (await Promise.all, try/catch per
      position): when a match is found set `p.ret = [return_min, return_max]`, else leave `p.ret` untouched.
      Test (`buildServer.test.ts`) with an injected fake `getSeriesReturn` proving the override and the
      leave-as-is path, and that a throwing dep does not break the tool.

## Verification
- `npm run build` + `npm test` (unit; fake executors, no live DB).
- Manual (user): restart server + trigger dashboard; the Activos "Retorno" shows the real DB range
  (e.g. 10%–12%), not 1200%, and products Claude left without `ret` now show their DB return.

## Route
Delegated-direct: one writer (4 files: new module + test, buildServer + its test). Parent owns this doc,
spot-checks, and commits each work unit. TDD strict. Model: sonnet.

## Progress / Evidence
- Implemented by a delegated writer (sonnet), TDD strict. Parent spot-check: `npm run build` clean,
  `npx vitest run` → Test Files 20 passed, Tests 104 passed (was 96; +8 new). Diff reviewed:
  SQL/threshold/NaN gating correct; enrichment is best-effort (try/catch per position) and runs before
  both `buildPortfolioView` and `savePortfolio`, so the persisted portfolio also gets the authoritative ret.
- Pending: manual verification by the user (restart server, trigger dashboard, confirm the Activos
  "Retorno" shows the real DB range instead of 1200%).
