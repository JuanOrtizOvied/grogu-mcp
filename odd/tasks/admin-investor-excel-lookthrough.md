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

- [x] T1 `src/domain/lookThrough.ts` + test — look-through allocation, injectable async
      `LeafClassifier`, returns `{ rows: DRowFraction[]; unresolved: string[] }`.
      DONE commit `0e44c18`; 10 tests green; full suite 324/324; tsc clean.
- [x] T2 `src/domain/leafClassifier.ts` + test — OpenAI-backed `LeafClassifier` fallback
      (injected fetch), constrained to leaf ids, cached, degrades to null. commit `08193fe`; 7 tests.
- [x] T3 refactor `src/excel/generate.ts` — `generarExcelDesdeAsignacion(rows)`; template
      untouched (only column D + geo formulas). commit `5db1dd9`; 8 tests.
- [x] T4 `src/admin/adminRoutes.ts` — `GET /admin/investors/<id>/excel` route + "Excel ↓"
      links (list + detail) + `AdminDeps.descargarExcelInversionista?` + `X-Grogu-Unresolved`
      header. commit pending; 27 admin tests.
- [x] T5 `src/worker.ts` — wired the excel dep: getPortfolio -> itemsToPosiciones ->
      lookThroughAllocation(CROSSWALK + LLM fallback) -> generarExcelDesdeAsignacion. Exported
      CROSSWALK from classifyProduct.ts. Typecheck (app + worker) clean; full suite 340/340.

- [x] T6 Per-product classification VIEW (user request): `classifyPositionsToTemplate` per-product
      primitive (lookThroughAllocation now aggregates on top of it); `InvestorDetail.clasificacion`
      + `InvestorDataDeps.classifyPositions`; admin detail section "Clasificación según el template"
      (Producto | Ponderación | Categoría › Rubro › Subcategoría con % + no-clasificados); worker wires
      classifyPositions via CROSSWALK + LLM; degrades to empty on LLM error. commit `4105ead`;
      suite 348/348; tsc clean.

## Fix: unclassified holdings (Pietro Solari — Excel summed 81.5%)
- Root cause (verified on real DB + real LLM): 5 holdings had no `sub` and no `underlying`
  (AFP Profuturo Fondo 2 + 4 "Plan de retención AJG" = 18.5%); the LLM fallback was active but
  returned NONE because the prompt offered NONE as an easy out. No positions were dropped (sum=100%).
- Fix (commits `39fa522`, `fdd251a`): leafClassifier prompt now ALWAYS picks the closest leaf
  (NONE only for empty/non-holding), with heuristics; geography/credit follows the PAYER, not the
  investor's country. Verified: Pietro now totals 100%; retention plans → US Treasuries, AFP → Perú.
- Note: forced best-fit means some edge mappings are approximate; the "Clasificación" section
  surfaces each one for review. Per-name overrides were explicitly NOT used (user chose the LLM).

## T7 Persist template classification per product (user request)
- On save (`mostrar_dashboard`, fresh positions), each product's look-through classification is
  computed and stored in `metadata.clasificacionTemplate` (array of {leafId, categoria, rubro,
  sub, portion}) + `metadata.sinClasificar`. Commit `7e97539`.
- New pure helpers (TDD): `mergeClasificacion(items, cls)` in userContext.ts; `composeLeafClassifier(byName, fallback)`
  in leafClassifier.ts (catalog getLeafByName → LLM). buildServer wires `classifyPositions` default =
  classifyPositionsToTemplate(pos, compose(getLeaf, LLM), CROSSWALK) and calls it in the save branch (best-effort).
- Verified live (read-only) on Pietro: every product maps, cobertura 100% (PIMCO→High Yield, AFP→Perú,
  retention plans→US Treasuries, Casa→Residencial, cuentas→Cash). Suite 355/355; tsc clean.
- CAVEATS (open): (1) forward-only — existing saved portfolios lack the field until re-saved (backfill
  migration pending if wanted). (2) Nothing READS the stored field yet — admin view/download still
  recompute via LLM; wiring them to prefer the stored classification is the natural follow-up.

## T8 Read stored classification + backfill (user: "ambos")
- Read side (commit `fe8279d`): `storedClassification(p)` reads persisted clasificacionTemplate/sinClasificar
  back into a PositionClassification (canonical labels via taxonomy); `classifyPositionsToTemplate`
  and `lookThroughAllocation` take `{ preferStored }`. Worker admin detail + Excel download now pass
  preferStored:true and recompute (catalog getLeafByName → LLM) only for products without it.
  Posicion gains optional clasificacionTemplate/sinClasificar (excluded from PosicionNormalizada).
  Tests added; suite 361/361; tsc clean (app + worker).
- Backfill (commit `097c366`): src/db/backfill-clasificacion.ts (npm run backfill:clasificacion),
  DRY-RUN by default, --apply to write, --force to re-classify. Idempotent (skips items that already
  have it); additive UPDATE of metadata by item id; no montos. DRY-RUN verified: 12 portfolios / 260
  items, all to populate; classifications sensible (incl. multi-leaf look-through). APPLY pending user
  go-ahead (prod write).

## T9 Per-investor "Clasificar y guardar" button (user: option 1, conditional)
- Decision (user): a per-investor button (safe for Worker limits), shown ONLY when the
  investor has pending products. "Pendiente" = NOT (persisted AND fully resolved): never
  saved, OR saved but unresolved. Visibility reads the STORED state, not the on-view recompute.
- Read side: lookThrough `isStoredResolved(p)` + `hayClasificacionPendiente(posiciones)`;
  investorData exposes `clasificacionPendiente`; adminRoutes renders the button + `POST
  /admin/investors/<id>/clasificar` (auth-gated, 303 back). worker `clasificarInversionista`
  recomputes (catalog→LLM) the pending ones and persists in place.
- Persist safely: db `updateItemMetadata(exec,id,meta)` (additive UPDATE by id; NO
  delete/reinsert → no data loss, no dropped items). getPortfolio now returns item `id`.
- Shared `src/domain/clasificacionBackfill.ts` `computeClasificacionUpdates(items,...)` backs
  BOTH the button and the backfill script (same rule). Candidate gate = itemsToPosiciones
  contract (`isLivePosition`: n/c/g/liq + peso>0). CRITICAL: legacy rows carrying only an old
  absolute `a` (monto, confidential) and NO `peso` are excluded and never read as a weight.
- VERIFIED (read-only): backfill dry-run dropped from candidatos=260/sin_resolver=143 to
  candidatos=117/sin_resolver=0 once the legacy gate was applied — i.e. ALL 117 real live
  positions classify cleanly; the 143 were dead seed/demo rows the live app already ignores.
  Suite 379/379; tsc clean (app+worker). Commit f21be49.

## Decisions settled during build
- Excel TEMPLATE file is NOT changed (user, 2026-12-17). Generation only writes column D
  and the geo formulas; categories/subcategories/rows are untouched. Same template for
  dashboard and admin download.
- Look-through applies to the ADMIN download. The live dashboard `descargar_excel` tool is
  left unchanged (still dominant-leaf via conversation-time `sub`). Unifying it is a follow-up.
- LLM classifier chaining to `getLeafByName` (boba catalog fuzzy) before the LLM is a
  possible future refinement; current fallback is crosswalk -> LLM only.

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
