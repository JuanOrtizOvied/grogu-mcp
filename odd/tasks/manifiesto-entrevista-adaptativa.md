# Feature: manifiesto-entrevista-adaptativa

## Objective
Hacer la entrevista del manifiesto **híbrida**: las preguntas las **redacta Claude**
(adaptadas a la persona y a su portafolio) pero el **servidor sigue gateando** que sea
UNA pregunta a la vez. Recupera la adaptatividad que se perdió al pasar al guion fijo,
conservando el candado anti-batching.

## Problem
Hoy `entrevista_manifiesto` entrega un guion FIJO de 8 preguntas desde
`manifiestoGuia.ts` (mismas para todos, el servidor controla el texto). Eso garantiza
"una a la vez" pero quita la personalización. Queremos que Claude elija/redacte la
siguiente pregunta según la persona, sin perder el gate.

## Design (protocolo híbrido)
Estado persistido por cuenta en `manifesto_interview`:
- `answers`: lista de turnos `{ seccion, pregunta, respuesta }` (ahora guarda también el
  texto de la pregunta, porque es adaptativo).
- `pending`: la pregunta actualmente hecha y a la espera de respuesta `{ seccion, pregunta }`,
  o `null`.

Tool `entrevista_manifiesto({ respuesta?, siguiente_pregunta?, seccion? })`:
1. Si viene `respuesta`: exige que haya `pending` → registra `{pending.seccion, pending.pregunta, respuesta}` y limpia `pending`. Sin `pending` → error.
2. Si viene `siguiente_pregunta` (+ `seccion` válida): **GATE** → si todavía hay `pending`
   (no se respondió), error "ya hay una pregunta pendiente". Si no, fija `pending` = la nueva.
3. Devuelve: la pregunta pendiente a hacer, `cubiertas`/`faltantes` (de las 5 secciones) y
   `completo` (todas las secciones con ≥1 respuesta). Cuando completo, también `respuestas`.

El invariante duro = **una sola pregunta pendiente a la vez** → Claude no puede registrar
la pregunta N+1 sin haber respondido la N. El TEXTO lo pone Claude; el ORDEN/cadencia, el servidor.
`manifiestoGuia.ts` pasa a ser **sugerencias** por sección (scaffolding en el prompt), no guion rígido.

## Scope
- `src/db/grogu-schema.sql`: `ALTER TABLE manifesto_interview ADD COLUMN IF NOT EXISTS pending jsonb` (idempotente).
- `src/db/manifestoInterview.ts`: tipo `InterviewTurn {seccion,pregunta,respuesta}`; `getInterview` → `{answers, pending}`; `saveInterview(userId,{answers,pending})`; `resetInterview`. Tolerante a filas viejas (questionId).
- `src/domain/manifiestoEntrevista.ts`: `pasoEntrevista(state, input)` puro (gate + registro + cobertura + completo) + helpers de cobertura. Totalmente testeable sin BD.
- `src/mcp/buildServer.ts`: reescribir tool `entrevista_manifiesto` (nuevo input), usar `pasoEntrevista`; actualizar `PersistenceDeps` (get/save/reset).
- `src/worker.ts`: cablear `saveInterview`.
- `src/mcp/buildServer.ts` prompt `crear_manifiesto`: Paso 2 → Claude redacta preguntas adaptativas por sección, etiqueta `seccion`, usa el feedback de cobertura, una a la vez.
- Tests por capa (TDD). Actualizar fakes de persistencia en tests.

## Out of scope
- Cambiar el preview del borrador (`mostrar_manifiesto`) ni el guardado/versionado.
- Tocar OAuth / modo token.

## Constraints
- TDD ENABLED (vitest). Checks por tarea: `npm test` + tsc (main + worker).
- Migración idempotente; CI corre `migrate:grogu` antes de `wrangler deploy`.

## Tasks
- [x] T1 — BD: columna `pending` + capa de datos (getInterview {answers,pending} / saveInterview / resetInterview), tolerante a filas viejas. Tests. (commit 76826e9)
- [x] T2 — `manifiestoEntrevista.ts`: `pasoEntrevista` puro (gate one-pending, registro, cobertura, completo) + helpers. Tests puros. (commit 76826e9)
- [x] T3 — Reescribir tool `entrevista_manifiesto` + wiring (PersistenceDeps/worker/default) + tests (listada, anónima, contrato de entrada). (commit 76826e9)
- [x] T4 — Prompt `crear_manifiesto` Paso 2 adaptativo + test de wiring.

Nota: T1–T3 aterrizaron en un solo commit (76826e9) porque el cambio de API de la capa
de datos rompe a sus callers (tsc global); separarlos dejaría commits en rojo. T4 va aparte.

## Acceptance criteria
- Claude puede proponer el texto de cada pregunta; el servidor rechaza una pregunta nueva mientras haya una `pending` sin responder.
- El servidor reporta secciones cubiertas/faltantes y `completo` cuando las 5 tienen ≥1 respuesta.
- `npm test` + tsc (main + worker) verdes por tarea.

## Delivery
`ask-on-risk`. Commits por tarea en rama `feat/manifiesto-entrevista-adaptativa`. Push/merge = decisión del usuario.

## Progress log
- 2026-12-06: doc creado. Rama desde main.
- 2026-12-06: T1–T3 (core) en 76826e9 — 222 tests + tsc main/worker verdes. T4 (prompt) a continuación. Modo vivo sin cambios.
