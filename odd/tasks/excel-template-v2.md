# Feature: excel-template-v2

## Objective
Update the downloadable Excel to the new SABBI "Ficha patrimonial" layout
(portafolio-foro-v071226.xlsx), and restore the geographic-breakdown formulas
that are blank in that file, keeping the file a STANDALONE single sheet.

## Context
`generate.ts` loads the bundled template `src/excel/plantilla.xlsx` and fills
only the leaf D cells (by taxonomy dRow) with Actual% fractions; subtotals/totals
are template formulas. The new file keeps the exact same leaf dRows
(17,18,19,21,28,30,32,34,36,38,45,46,48,49,51,52,59-63,65-70,77,78,79,81,82,89),
so the fill logic is unchanged.

Reference workbook Ficha_patrimonial_SABBI_-_formato-07-12.xlsx (10 sheets) has
the geo formulas on its "Portafolio final" sheet, but they reference the 7 source
sheets (e.g. 'Cash y Equivalentes'!D6, 'Inversiones Directas'!D15). In a
single-sheet download those become #REF — the very thing the user just removed.

## Tasks
- [x] T1 — replace plantilla.xlsx with portafolio-foro-v071226.xlsx + regen bundle + verify fill tests. (commit ceeb508)
- [x] T2 — geographic formulas (D102/D103/D107/D108), standalone same-sheet. (commit pending)

## Decision (user)
Same-sheet formulas based on the leaf % rows (not MCP-computed values). Written
in generate.ts (not baked into the binary template) so they are reviewable,
tested, and survive future template swaps. Convention: cash (D89)->Perú,
mercados privados (D28..D38)->Extranjero; every leaf appears once -> sums 100%.
D8 (empresas) stays a blank input; D107/D108 = D102*D9 / D103*D9 (empresas-direct
term dropped — needs source sheets, is 0 standalone). Geo cells already carry the
% number format in the template.

## Checks
- `npm test`, `tsc -p tsconfig.json`, `tsc -p tsconfig.worker.json`. Bundle regen via `npm run assets`.

## Delivery
`ask-on-risk`. Branch `feat/excel-template-v2`. TDD: enabled (vitest).

## Progress log
- 2026-12-07: feature doc; confirmed new leaf dRows == taxonomy dRows; reference geo formulas are cross-sheet (blocker for standalone).
