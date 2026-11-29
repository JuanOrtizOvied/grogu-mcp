# ODD feature: panel-adaptive-data

## Objective
Make the SABBI dashboard (`src/ui/panel.html`) render correctly from REAL portfolio data,
not only the built-in demo dataset. Today the Vista global charts come up empty and the KPIs
show "0" when fed real positions.

## Problem / root cause (diagnosed 2026-11-29)
The panel's data layer is hardcoded to the demo taxonomy and demo scale:
- `CLASES`, `GEO`, `GROUPS`, `GROUP_OF`, `BENCH_CLASE/GEO`, `MK_OF` are fixed lists keyed by the
  demo's class/geo names. Real positions use different `c`/`g` values (e.g. "Fondo de fondos",
  "Real Estate") → class/geo aggregations sum to 0 → the main charts (`c-clase-bar`, base-100) are empty.
- Real positions lack `ret` → `volOf` returns undefined → the base-100 synthetic series produces NaN.
- Amounts `a` are millions-as-decimal (0.132 = USD 132k); the panel formats "USD {fm(a)} M" with 0
  decimals, so a small real portfolio rounds every amount/total to "0".

## Scope / constraints
- Only `src/ui/panel.html` (the panel design + its app JS). No server/tool changes.
- MUST NOT break the other views (temas, activos, custodios, comisiones): the hardcoded structures
  are shared. Derive the LIST structures from data ordered by the demo list as a hint; turn the
  MAP lookups (GROUP_OF, GROUP_COLOR, BENCH_*, volOf) into fallback-aware lookups.
- The demo dataset (no injected positions) must keep rendering exactly as before.

## Tasks
- [x] T1: derive taxonomies from the actual positions so the charts fill. (implemented; syntax-checked +
      demo path proven identical by construction; VISUAL verification by the user pending.)
      - add `orderBy(items, hint)`, `groupOf(c)=GROUP_OF[c]||c`, `groupColor(g)=GROUP_COLOR[g]||PAL`.
      - reassign CLASES/GEO/GROUPS from `uniq(POS...)` ordered by the existing fixed lists (as hint).
      - route groupList/keyOf and the GROUP_OF call sites (temas, activos drawer) through groupOf.
      - benchmark datasets: include only when at least one present class/geo has a BENCH value.
      - `volOf` default (~0.02) for unknown classes so the base-100 series never NaNs.
- [x] T2: adaptive money units so small real portfolios don't show "0". (implemented; also normalizes
      `ret` that arrives as percent (11.63 -> 0.1163) and gates the "Inversionista demo." prefix to the
      demo. Syntax-checked + demo path identical; VISUAL verification by the user pending.)
      - a `money(vMillions)` helper: ≥1M → "USD x.x M"; else "USD n mil" (thousands).
      - apply to the Vista global KPIs/labels/insight (k-total, class/liq meter metas, insight).
- Verify: `npm run build` + the user visually confirms in Claude that the real portfolio fills the
  charts and the totals show real figures. Demo preview (`npm run preview`) still looks identical.

## Route
Direct inline (single file, fully mapped). TDD: panel JS is browser-only (Chart.js + DOM), not
unit-testable here; verification is build + visual. Second issue ("auto-open on the right side") is
tracked separately — it is host-controlled MCP App presentation, pending an Apps SDK capability check.

## Progress / Evidence
- T1 committed `cf8b3b4`; T2 committed `df254a9` (both on main). Build clean, 96 tests pass,
  `node --check` of the panel app script OK. Amount sites all routed through `fma` (15 uses, 0 left on `fm`).
- T1 VISUALLY CONFIRMED by the user (Activos view: classes/themes/% cartera fill with real data).
- T2 awaiting the user's visual confirmation (monto in thousands + real returns after a server restart).
- Open: issue 2 (MCP App not auto-opening on the right) — host-controlled presentation; needs an
  ext-apps/Apps SDK capability check for a presentation/placement hint.
