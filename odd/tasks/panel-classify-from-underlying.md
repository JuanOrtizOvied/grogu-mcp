# ODD feature: panel-classify-from-underlying

## Objective
Fill each position's Sabbi taxonomy leaf (`sub`) SERVER-SIDE from the catalog, so the Excel
(and any taxonomy view) works even when Claude doesn't classify. User decision 2026-11-29:
derive it from the catalog, like the return.

## Problem / root cause (diagnosed 2026-11-29)
- The Excel template maps each position to a Sabbi taxonomy LEAF via `sub` (e.g. `pub-rv-us-large`).
- Positions arrive with `sub = null` (unclassified) → `descargar_excel` fails.
- `catalog_product.asset_class` is COARSE (6 buckets, blended %) and does NOT identify a leaf.
  The usable field is **`underlying`** (jsonb array of `{name, slugs, percentage}`), whose ~28 slugs
  map almost 1:1 to the Sabbi leaves. 420/525 products have a single underlying; 105 are blends.

## Crosswalk (catalog underlying slug -> Sabbi leaf id) — AUTHORITATIVE, verified against the live catalog
```
acciones-peru                                 -> pub-rv-peru
bonos-corporativos-investment-grade-aaa-bbb   -> pub-rf-ig
bonos-high-yield                              -> pub-rf-high-yield
bonos-latinoamerica                           -> pub-rf-latam
bonos-mercados-emergentes-global              -> pub-rf-emergentes
bonos-peru                                    -> pub-rf-peru
cash                                          -> cash-depositos-mm
club-deals-deuda-privada-peru                 -> cd-deuda-privada-peru
club-deals-deuda-privada-usa-y-otros          -> cd-deuda-privada-extranjero
club-deals-otros-peru                         -> cd-otros-peru
club-deals-otros-usa                          -> cd-otros-extranjero
club-deals-real-estate-peru                   -> cd-real-estate-peru
club-deals-real-estate-usa-y-otros            -> cd-real-estate-extranjero
commodities                                   -> otros-commodities-otros
cripto                                        -> otros-cripto-otras
desarrollados-ex-us                           -> pub-rv-desarrollados-ex-us
hedge-funds                                   -> mp-hedge-funds
infrastructure-privada                        -> mp-infraestructura
mercados-emergentes-ex-peru                   -> pub-rv-emergentes-ex-peru
oro                                           -> otros-commodities-oro
private-credit-senior                         -> mp-deuda-privada
private-equity                                -> mp-private-equity
real-estate-privado-fondos                    -> mp-real-estate
us-large-cap                                  -> pub-rv-us-large
us-mid-small-cap                              -> pub-rv-us-mid-small
us-treasuries-corto-plazo                     -> pub-rf-us-treasuries
us-treasuries-largo-plazo                     -> pub-rf-us-treasuries
venture-capital                               -> mp-venture-capital
```
Not mapped (no clean Sabbi leaf): `reits-publicos` -> leave unclassified.

## Approach / constraints
- Blends (>1 underlying): use the DOMINANT underlying (highest percentage). Documented approximation;
  a future improvement could split a position proportionally across leaves.
- Enrich `p.sub` only when it is null/empty (don't clobber a sub Claude explicitly set).
- Best-effort: a missing/broken catalog DB never breaks the dashboard (try/catch per position).
- Only fill a leaf that passes `isValidLeafId` (defensive: crosswalk targets a real leaf).
- TDD strict (`npx vitest run`). Artifact language English.

## Tasks (TDD)
- [x] T1 + T2 (delegated writer, sonnet; RED before GREEN; build clean; 115 tests pass).
- [x] T1: `src/db/classifyProduct.ts` + test — `getLeafByName(exec, name, umbral=0.5): Promise<string|null>`.
      SQL picks the best-matching product by bidirectional word_similarity and returns its `underlying`
      + score; JS gates on score, picks the dominant underlying slug, maps via the crosswalk, returns the
      leaf id or null (unknown slug / low score / no underlying). Crosswalk is a const in this module.
- [x] T2: wire into `mostrar_dashboard` (`buildServer.ts`): add `getLeaf?: (name)=>Promise<string|null>`
      dep defaulting to `(n)=>getLeafByName(poolExecutor, n)`; in the existing enrichment loop, when
      `p.sub` is null/empty set it to the derived leaf (best-effort). Tests: override-when-null,
      keep-when-provided, throw-is-swallowed.

## Verification
- `npm run build` + `npm test`.
- Integration (parent): run getLeafByName against the live catalog for the user's real products and
  confirm the leaf (e.g. "Fondo Edifica Core VI" -> cd-real-estate-peru).
- Manual (user): restart + trigger dashboard, then Descargar Excel succeeds.

## Route
Delegated-direct: one writer (new module + test, buildServer + its test). TDD strict. Model: sonnet.

## Progress / Evidence
- Implemented by a delegated writer (sonnet), TDD strict. Parent spot-check: build clean, 115 tests pass
  (+10). Diff reviewed: crosswalk/SQL/dominant-sleeve/isValidLeafId guard correct; enrichment runs in the
  existing best-effort loop and only fills an empty sub.
- Integration (live catalog): Fondo Edifica Core VI B -> cd-real-estate-peru; Fondo Edifica Global D ->
  cd-real-estate-extranjero; Fondo Visión Largo Plazo Global B -> mp-private-equity. All valid leaves.
- Pending: user restart + Descargar Excel succeeds for matched products.
