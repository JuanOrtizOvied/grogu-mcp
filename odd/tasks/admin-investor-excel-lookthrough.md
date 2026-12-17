# Feature: admin-investor-excel-lookthrough

**Branch:** `feat/admin-investor-excel-lookthrough`
**TDD:** strict (source: session config / `Strict TDD Mode: enabled`). Runner: `npm test` (vitest).

## Objective

In `/admin`, let an admin see every investor with their portfolio and download the
SABBI dashboard Excel (the bundled `plantilla.xlsx`) for any investor, generated
from the stored portfolio.

## Problem

The stored portfolio carries boba `asset_class` / `underlying` breakdowns (from the
Boba Fett catalog or from web classification by Claude). The Excel template is filled
by taxonomy **leaf** (`sub` -> column D `dRow`). The boba classes/underlyings differ
from the template leaves, so a stored portfolio cannot be turned into the Excel
without a homologation step.

## Decision (product)

- **Look-through split**: each position is split across template rows by the `underlying`
  breakdown percentages (not dominant-leaf). Confirmed by user 2026-12-17.
- **LLM only as fallback**: resolve `underlying` slugs via the existing deterministic
  `CROSSWALK` (`src/db/classifyProduct.ts`) first; call an LLM classifier only for slugs
  (or positions) the crosswalk cannot map.

## Design defaults (documented, not user-blocking)

- Look-through source = boba `underlying` breakdown `[{ slugs, percentage }]`.
- Per position, resolution order: (a) underlying breakdown via crosswalk; unmapped slugs ->
  LLM; (b) no underlying but valid `sub` -> 100% to that leaf; (c) else classify product
  name/class via LLM.
- Fractions are over the grand total of all position weights. Unresolved shares are NOT
  invented into a wrong row: they are reported (admin warning) and left unallocated, so
  column D may sum < 100% when something is unmapped.
- LLM classifier constrained to the taxonomy leaf id set; in-process cache by slug/name.

## Scope / constraints

- Confidentiality unchanged: only weights (`peso`) are read; no montos (see no-store-montos).
- Reuses existing `plantilla.xlsx`, `TAXONOMY`, `CROSSWALK`, `generarExcel` geo formulas.
- Admin download is low-volume / one-off; an LLM round-trip per unmapped slug is acceptable.

## Tasks

- [ ] T1 `src/domain/lookThrough.ts` + test — look-through allocation, injectable async
      `LeafClassifier`, returns `{ rows: DRowFraction[]; unresolved: string[] }`.
- [ ] T2 `src/domain/leafClassifier.ts` (or db/) + test — OpenAI-backed `LeafClassifier`
      fallback (injected fetch), constrained to leaf ids, cached.
- [ ] T3 refactor `src/excel/generate.ts` — `generarExcelDesdeAsignacion(rows)` consumed by
      both the dashboard path and the admin path; keep geo formulas. + test.
- [ ] T4 `src/admin/adminRoutes.ts` — `GET /admin/investors/<id>/excel` route + "Descargar
      Excel" buttons (investors list + detail) + `AdminDeps.generarExcelInversionista?`. + test.
- [ ] T5 `src/worker.ts` — wire the excel dep: getPortfolio -> itemsToPosiciones ->
      lookThrough (crosswalk + catalog getLeafByName + LLM) -> generarExcelDesdeAsignacion. + test.

## Acceptance

- From `/admin/investors` an admin downloads a valid `.xlsx` for an investor whose column D
  reflects the look-through split of their stored portfolio.
- Mapped slugs resolve without any LLM call; only unmapped ones trigger the LLM.
- Unresolved slugs are surfaced, never silently mapped to a wrong row.
- `npm test` green; no montos read or written.

## Progress

- 2026-12-17: feature created; branch cut from main. Exploration done via CodeGraph
  (generate.ts, taxonomy.ts, actualAllocation.ts, classifyProduct.ts CROSSWALK,
  userContext itemsToPosiciones, adminRoutes, worker admin wiring). Starting T1.
