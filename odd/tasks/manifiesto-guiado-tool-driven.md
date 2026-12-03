# Feature: manifiesto-guiado-tool-driven

## Objective
Hacer que la redacción del manifiesto ("Mi Filosofía de Inversión") sea
**tool-driven** en vez de prompt-driven, resolviendo dos fallas reales:
1. Grogu agrupa varias secciones/preguntas de golpe (debería ser UNA a la vez).
2. El panel de la derecha no aparece durante la redacción (solo se abre con
   `mostrar_manifiesto`, que además solo muestra lo YA guardado).

## Problem
- El flujo lo maneja el prompt `crear_manifiesto` (buildServer.ts:89). El prompt
  ya dice "UNA a la vez" pero es una sugerencia blanda → Grogu la ignora.
- `mostrar_manifiesto` (buildServer.ts:515) es el único `registerAppTool` atado a
  `MANIFESTO_UI`, tiene `inputSchema: {}` y lee de la BD → solo muestra el
  manifiesto guardado, no puede previsualizar un borrador.
- `guardar_manifiesto` es `registerTool` plano (sin `_meta.ui`) → guardar tampoco
  abre el panel. El prompt nunca instruye llamar `mostrar_manifiesto`.

## Decisions
- **Enforcement robusto con estado en BD** (elección del usuario, 2026-12-03). El
  progreso de la entrevista (respuestas + cursor) se persiste por usuario. La tool
  no entrega la pregunta N+1 sin registrar la respuesta N. El server es stateless
  por request, así que el estado DEBE vivir en BD.
- Entrevista en **chat**: la tool devuelve UNA pregunta de texto; Grogu la relé.
  (Los screenshots del usuario son conversacionales; no se mueve la UX al panel.)
- Guion fijo y ordenado de preguntas, agrupadas en las 5 secciones canónicas
  (`ManifestoSections`: filosofia, digo_vs_tengo, me_formo, principios,
  puntos_ciegos). Fuente única en `src/domain/manifiestoGuia.ts`.
- Panel previsualiza el borrador: `mostrar_manifiesto` acepta `secciones`
  (parciales) + `titulo` opcionales — espejo del round-trip de `mostrar_dashboard`.
- Al guardar con `guardar_manifiesto`, se resetea la entrevista.

## Scope
- `src/db/grogu-schema.sql`: tabla `manifesto_interview` (idempotente).
- `src/db/manifestoInterview.ts`: get / recordAnswer (upsert + avanza cursor) / reset.
- `src/domain/manifiestoGuia.ts`: guion ordenado de preguntas + helpers puros.
- `src/mcp/userContext.ts`: extender `PersistenceDeps` con los métodos de entrevista.
- `src/worker.ts`: cablear las funciones de BD a la persistencia.
- `src/mcp/buildServer.ts`: tool `entrevista_manifiesto` (gated); `mostrar_manifiesto`
  acepta borrador; reescribir el prompt `crear_manifiesto`.
- Tests por cada capa (TDD).

## Out of scope
- Mover la entrevista al panel (stepper visual). Sigue en chat.
- Cambiar el modelo de versiones del manifiesto guardado.
- Tocar el dashboard o el banner de versión.

## Constraints
- TDD ENABLED (vitest). Checks por tarea: `npm test` + `npx tsc -p tsconfig.json`
  + `npx tsc -p tsconfig.worker.json`.
- Migración idempotente; CI corre `migrate:grogu` antes de `wrangler deploy`.
- Workers sin filesystem: si se tocan assets, `npm run assets`.

## Tasks
- [x] T1 — BD: migración `manifesto_interview` + capa de datos (get/record/reset) con tests. (RED 10→GREEN, 190 pass, tsc main+worker OK)
- [x] T2 — Guion `manifiestoGuia.ts` (8 preguntas, 5 secciones) + tool `entrevista_manifiesto` (gated por cursor en BD) + wiring de persistencia (PersistenceDeps + worker + default). (RED 6→GREEN, 197 pass, tsc main+worker OK)
- [x] T3 — `mostrar_manifiesto` acepta borrador (secciones/titulo) y lo previsualiza; fallback a guardado. (RED 1→GREEN, 198 pass, tsc main+worker OK). Sin rebuild de assets: el panel ya renderiza desde structuredContent.manifiesto.
- [x] T4 — Reescribir prompt `crear_manifiesto` (tool-driven: una pregunta a la vez → preview → guardar) + `guardar_manifiesto` resetea la entrevista al guardar. (RED 1→GREEN, 198 pass, tsc main+worker OK)

## Acceptance criteria
- `entrevista_manifiesto` devuelve exactamente UNA pregunta por llamada y no avanza
  sin registrar la respuesta anterior (cursor en BD). Al completar, devuelve las
  respuestas para que Grogu redacte.
- `mostrar_manifiesto({ secciones })` abre el panel con el borrador; sin input,
  muestra el guardado.
- El prompt `crear_manifiesto` orquesta: entrevista 1x1 → preview con panel →
  `guardar_manifiesto` → reset de la entrevista.
- `npm test` + tsc (main + worker) verdes por tarea.

## Delivery
`ask-on-risk`. Commits por tarea en rama `feat/manifiesto-guiado-tool-driven`.
Push/merge = decisión del usuario.

## Progress log
- 2026-12-03: doc creado. Usuario eligió enforcement robusto con BD. Rama creada
  desde `feat/manifiesto-version-banner` (banner aún sin mergear a main). Próximo: T1 (RED).
- 2026-12-03: T1 (467ad6c) tabla manifesto_interview + capa datos. T2 (9ad797c)
  guion + tool entrevista_manifiesto gated. T3 (03973a3) mostrar_manifiesto
  previsualiza borrador. T4 (pending commit) prompt tool-driven + reset al guardar.
  198 tests + tsc main/worker verdes. Sin rebuild de assets (no cambió HTML).
  Limitación conocida: el gate de BD garantiza el ORDEN (no se obtiene la pregunta
  N+1 sin registrar la N), lo que impide batchear; "esperar al humano entre
  preguntas" sigue guiado por el prompt. Rama sin mergear ni pushear.
