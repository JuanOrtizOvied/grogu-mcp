# Feature: tool-result-text-content

## Objective
Make `consultar_canon` and `buscar_producto` serialize their real data into the
tool result's `content` text block, so the MODEL can reason over it — not only
the panel via `structuredContent`.

## Problem (from live ChatGPT usage)
The model reported it could only see a count, never the canon fichas nor the
product classification. Evidence in code:
- `consultar_canon` (`buildServer.ts:378`): `content.text = r.mensaje`, which is
  only a count + guidance (`canonSearch.ts:65-69`). The fichas (`content`,
  `estado`, `contraargumento`, `conflicto_flag`, `dominio`) live only in
  `structuredContent`.
- `buscar_producto` (`buildServer.ts:351`): `content.text = r.mensaje`, only the
  confidence message (`catalogSearch.ts:73-90`). The classification
  (`asset_class`, `geographic_focus`, `underlying`, …) lives only in
  `structuredContent`.

In ChatGPT's Apps SDK the guaranteed channel to the model is the `content` text
block; `structuredContent` hydrates the widget. MCP's backwards-compat rule:
a tool returning structured content SHOULD also serialize it into a text block.

## Scope
- Serialize in the MCP handler layer (keeps search functions pure; mirrors how
  `mostrar_canon` composes its own text). `mensaje` stays as the guidance prefix.
- `mostrar_canon` (panel tool) is correct by design — NOT touched.
- `structuredContent` unchanged.

## Non-goals
- No `outputSchema` work. No DB/search changes.

## Tasks
- [x] T1 — serialize canon fichas + product classification into `content.text`;
  update the two existing text-assertion tests to RED, add coverage. (commit a3f9ffc)

## Checks
- `npm test` (vitest), `tsc -p tsconfig.json`, `tsc -p tsconfig.worker.json`.

## Delivery
`ask-on-risk`. Branch `fix/tool-result-text-content`. TDD: enabled (vitest).

## Progress log
- 2026-12-07: feature doc created; branch cut from main. 1 task.
- 2026-12-07: T1 done (commit a3f9ffc). RED (3 fails) → GREEN. 240 tests pass,
  tsc main + worker clean. New serializers `serializarCanon`/`serializarCatalogo`/
  `serializarProducto` in buildServer.ts; structuredContent unchanged; mostrar_canon
  untouched. Not pushed — user merges/deploys.
