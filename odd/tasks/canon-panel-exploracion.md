# Feature: canon-panel-exploracion

## Objective
Dar al canon de inversión una **superficie de exploración propia con UI**: un panel MCP App
que renderiza las fichas del canon como tarjetas con **badges de estado epistémico visibles**
(CONSENSO / TESIS_SABBI / ABIERTA / CONSENSO_CONDICIONADO), contraargumentos y conflictos, para
que la persona pueda conocer, indagar e investigar el canon — haciendo legible la capa de tesis SABBI.

## Problem
Hoy el canon solo se accede por la tool de texto `consultar_canon` (búsqueda semántica sobre
`canon_chunks`). Está bien modelado en datos (estado epistémico, contraargumento, conflicto) pero
es invisible en la experiencia: no hay UI y el estado solo lo ve el modelo, no la persona.

## Design (espeja el patrón de los paneles existentes: dashboard y manifiesto)
- `consultar_canon` (texto) se mantiene para el razonamiento del modelo.
- NUEVO App tool `mostrar_canon({ consulta, estado?, limite? })`: corre la misma búsqueda y ABRE el
  panel (`_meta.ui.resourceUri = CANON_UI`). structuredContent = `CanonSearchResult`.
- Panel content-addressed: `CANON_UI = ui://grogu/canon-${CANON_VERSION}` (hash del HTML, como MANIFESTO_UI).
- Tool `version_canon` (hash) para el banner "panel desactualizado".
- `registerAppResource(CANON_UI)` sirve `buildCanonAppHtml()`.
- La UI muestra badges por estado, contraargumento (callout), conflicto (⚠), dominio, aplicabilidad_peru,
  y una **leyenda** que explica los 4 estados (la honestidad epistémica, visible para la persona).
- SERVER_INSTRUCTIONS: mencionar el canon como tercera capacidad (explorar/indagar).

## Scope
- `src/ui/canon.html` (panel, tokens SABBI, light/dark, markers SABBI-CANON-APP).
- `scripts/bundle-assets.mjs`: agregar canon.html → `src/ui/canonHtml.generated.ts`.
- `src/ui/canon.ts`: loadCanonHtml / canonVersion / split / buildCanonAppHtml / buildCanonPreviewHtml (espejo de manifiesto.ts).
- `src/mcp/buildServer.ts`: CANON_UI/VERSION, App tool `mostrar_canon`, tool `version_canon`, registerAppResource, nota en SERVER_INSTRUCTIONS.
- Tests: canon.preview.test.ts, canon.version.test.ts, + extensiones en buildServer.test.ts.

## Out of scope
- Cambiar el esquema de `canon_chunks` ni la búsqueda semántica (`consultarCanon`).
- Tejer el canon dentro de la entrevista del manifiesto (posible feature futura).

## Constraints
- TDD ENABLED (vitest). Checks por tarea: `npm test` + tsc (main + worker). `npm run assets` regenera el bundle.
- El panel NO es asesoría: respeta el estado; TESIS_SABBI no es consenso.

## Tasks
- [x] T1 — UI del canon: canon.html + bundler + canonHtml.generated.ts + canon.ts (renderer) + tests (preview, version). (commit 1262bd7)
- [x] T2 — Wiring en buildServer: CANON_UI/VERSION + App tool mostrar_canon + version_canon + registerAppResource + SERVER_INSTRUCTIONS + tests.

## Acceptance criteria
- `mostrar_canon` registrada como App tool (resourceUri), devuelve structuredContent con `candidatos` y abre el panel.
- El panel pinta badges por estado, contraargumento/conflicto, y una leyenda de los 4 estados.
- `version_canon` devuelve el hash; el recurso CANON_UI se sirve.
- `npm test` + tsc (main + worker) verdes por tarea.

## Delivery
`ask-on-risk`. Commits por tarea en rama `feat/canon-panel-exploracion`. Push/merge = decisión del usuario.

## Progress log
- 2026-12-06: doc creado. Rama desde main.
- 2026-12-06: T1 (UI) en 1262bd7. T2 (wiring) a continuación. 232 tests + tsc main/worker verdes. Modo vivo sin cambios.
