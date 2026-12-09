# Feature: panel-boba-clase-tema

## Objective
In the panel's "Activos" table, show per position:
- Clase column → boba `asset_class` breakdown WITH percentages ("Mercados Privados 80.2%, Club Deals 19.8%").
- Tema column → boba `underlying` ("Private Credit Senior 32.4%, Private Equity 19.9%, …").

## Facts (verified)
- boba catalog_product.asset_class & underlying are arrays of {name, slugs, percentage}
  (confirmed in catalogSearch.test.ts / buildServer.test.ts fixtures). `name` is the display label.
- Positions carry `cod` (boba code) and `n` (name). mostrar_dashboard already enriches each
  position best-effort (getSeriesReturn, getLeaf) by name — same place to add the lookup.
- Panel renderActivos (panel.html ~1242) builds the row: Clase=p.c, Tema=p.t||"Sin tema".

## Design
- Match by `cod` (exact) when present, else by name (word_similarity ≥ 0.5). New
  src/db/catalogClassification.ts `getCatalogClassification(exec,{code,name})` → {asset_class, underlying} | null.
- Pure formatter src/domain/breakdown.ts `formatBreakdown(raw)` → "Name pct%, …" sorted desc; null when empty.
- Posicion gains optional claseDetalle/temaDetalle; normalizar passes them; mostrar_dashboard
  sets them from the lookup (best-effort). buildServer deps += getClasificacion (wired to boba in worker).
- panel.html renderActivos: Clase = p.claseDetalle || p.c ; Tema = p.temaDetalle || p.t || "Sin tema". Rebuild bundle.
- Filters/charts keep using the primary class (p.c) — unchanged.

## Tasks
- [x] T1 — getCatalogClassification (by code/name) + formatBreakdown + tests. (1 commit)
- [x] T2 — Posicion/normalizar fields + mostrar_dashboard enrichment + buildServer/worker wiring + panel render + bundle + tests. (1 commit)

## Evidence
- T1 commit 617c0f8. T2 commit: see git log. Full suite 307 tests green; tsc main + worker clean; bundle rebuilt.
- Match key: `cod` exact → name fuzzy ≥0.5. Unmatched → null → panel falls back to p.c / p.t.
- Filters/charts unchanged (still keyed on primary class p.c).

## Checks
- `npm test`, `tsc -p tsconfig.json`, `tsc -p tsconfig.worker.json`, `npm run assets` (rebuild panel bundle).

## Delivery
`ask-on-risk`. Branch `feat/panel-boba-clase-tema`. TDD: enabled.
