# Feature: no-store-montos

## Objective
Never persist portfolio amounts (montos, USD) in the database — they are
confidential. Amounts only render in the LIVE dashboard from data the client
sends in-session. The DB stores each position's relative weight (`peso`, %) so a
reloaded portfolio can show proportions, never an absolute USD figure.

## Problem
The monto (`a`, USD millions) is persisted in THREE sinks:
1. `portfolio_items.monto` column — `mapPositionsToItems` (userContext.ts).
2. `portfolio_items.metadata` JSON — `metadata: p` stores the whole position incl. `a`.
3. `interactions.args` JSON — `logInteraction` stores the raw tool input, and
   `sanitizeArgs` only redacts secret-looking keys and does not descend into the
   `posiciones` array, so `posiciones[].a` is stored verbatim.

The panel is built 100% on absolute USD: `a` drives costs (`p.a*p.ter*1e6`),
weighted returns (`retOf`), totals and every view; the "USD" unit is hardcoded.
So a proportions-only reload is a new panel MODE, not a flag.

## Decisions (user)
- Reload shows ONLY proportions (%), never absolute USD. (chosen)
- Do the full visual panel `%` mode (Parte 1 + Parte 2). (chosen)

## Scope
- Parte 1 (T1): stop persisting montos in all 3 sinks; store `peso` (%) in
  metadata; reconstruct `a` from `peso` on reload.
- Parte 2 (T2): panel `proporciones` mode — reload opens the panel showing `%`
  instead of USD, and neutralizes cost/absolute-USD views. Wire a
  `proporciones` flag from the reload path through structuredContent + bridge.

## Non-goals
- Purging montos already stored in prod rows (needs a separate, authorized DB
  migration). Flag to user as follow-up.
- Changing the LIVE (fresh-positions) dashboard: it keeps showing real USD.

## Tasks
- [ ] T1 — data layer: no monto in column/metadata/logs; store+reconstruct `peso`. Tests. (1 commit)
- [ ] T2 — panel `proporciones` mode + reload wiring + bundle regen. Tests. (1 commit)

## Checks
- `npm test`, `tsc -p tsconfig.json`, `tsc -p tsconfig.worker.json`.
- Panel bundle regenerated (`scripts/bundle-assets.mjs`) when panel.html changes.

## Delivery
`ask-on-risk`. Branch `feat/no-store-montos`. TDD: enabled (vitest).

## Progress log
- 2026-12-07: feature doc created. Explored all 3 sinks + panel USD assumptions.
  User chose proportions-only reload + full panel % mode.
