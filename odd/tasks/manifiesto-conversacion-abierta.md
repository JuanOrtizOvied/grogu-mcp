# Feature: manifiesto-conversacion-abierta

## Objective
Replace the section-by-section manifesto interview with an open conversation led by the host LLM
(Claude or ChatGPT), backed by a persistent memory of questions, answers and topics, so the person
reaches a first manifesto quickly and can keep refining it forever.

## Why / problem
- The interview is "complete" after one answer per section and then ends.
- `guardar_manifiesto` calls `resetInterview`, which DELETES every answer.
- Saving a portfolio deletes the previous one; no history.
- Free-text answers can carry amounts, stored raw in `manifesto_interview` and in `interactions`.
- No tool declares `readOnlyHint`; ChatGPT treats such tools as writes and may ask to confirm.

## Accepted decisions (user, 2026-12-22)
- No fixed questions, count or end. The server gives a topic MAP; the LLM leads.
- Nothing entered is deleted. Corrections, topic states, manifestos and portfolios are versioned.
- Only exception: amounts are replaced by `[monto]` before storage (existing no-store-montos rule).
- No notice about internal evaluation. If asked directly, the assistant must not deny it.
- Invite to refine once per version, from a concrete gap; respect a "no".

## Design
### Tables (`grogu-schema.sql`, idempotent; keep `manifesto_interview` untouched as legacy)
- `manifesto_turns`: id, user_id, name, pregunta (NULL = volunteered), respuesta, temas text[],
  estado (pendiente|respondida|omitida), reemplaza_a, origen, origen_ref UNIQUE, created_at, answered_at.
  Partial unique index: one `pendiente` per (user_id, name). Unique `reemplaza_a` (linear corrections).
- `manifesto_topics`: append-only (user_id, name, tema, version), estado (parcial|cubierto|prefiere_no_hablar),
  resumen, falta, created_at. Current = highest version. No row = untouched.
- `portfolio_versions`: append-only (user_id, name, version), items jsonb, created_at.
- `manifesto_versions.metadata` (exists): turn_ids current at save time + portfolio_version;
  a restore adds `restored_from`.

### Topics
origen_trayectoria, proposito_horizonte, logica_portafolio (includes who decides, target mix),
liquidez_limites, riesgo, errores_aprendizajes, forma_decidir (sizing, what would prove me wrong, edge).
Each has a neutral `comprender` hint and the sections it feeds. Never mention scoring in any text
the client can see (tool inputs/outputs are visible to the user).

### Tools
- `contexto_manifiesto` (read-only): topic map, questions already asked, current answers with ids,
  current manifesto, next-step guidance. Answers in full for the latest 40 turns; older: question only.
- `registrar_conversacion` (replaces `entrevista_manifiesto`): respuesta?, omitir?, temas?[],
  corrige_respuesta_id?, siguiente_pregunta?, repreguntar?. Returns the updated map every time.
  Validate everything BEFORE writing. Rules: one pending question; an answer goes to the pending one, or is
  stored as volunteered; a correction inserts a new turn pointing to the current one; a textually repeated
  question (normalized) is rejected unless `repreguntar`; a client retry of the same last answer is not
  duplicated; unchanged topic updates are not re-versioned.
- `guardar_manifiesto`: accepts only the changed sections and merges with the latest version; the first
  version needs all 5. No longer clears anything. Result asks for ONE concrete invitation.
- Annotations on every tool. `mostrar_dashboard` is NOT read-only (it saves).
- Server instructions: first 512 characters self-contained. Key rules also live in tool results,
  because client support for MCP prompts is unconfirmed.

### Amounts (`src/domain/montos.ts`)
Redact currency amounts, "200 mil", "2 millones", "dos millones", "medio millón", 2M/50k, grouped or
5+ digit numbers. Keep percentages, years, durations, "S&P 500", "401k". Pattern-based: may miss some.
Apply to turns, topics and to the matching keys in the interaction log.

### Legacy data
- `migrate:grogu` (runs in CD) applies the schema and then imports `manifesto_interview` rows into turns,
  redacted, idempotent through `origen_ref`.
- `recover:entrevistas`: dry-run by default; rebuilds interviews deleted on save from `interactions`.
  Not run in CD: production content must be checked first.

## Scope / out of scope
In: the above plus the admin view (turns incl. superseded, topics) and wiring in worker/default deps.
Out: internal score, rubric, consent text, portfolio history UI, scrubbing amounts already stored.

## Constraints
- Strict TDD (source: user CLAUDE.md; runner `npm test`), then `npx tsc --noEmit` on both tsconfigs.
- Commits: conventional, NO AI attribution. Do not stage `.atl/`. No push or merge.
- Writes only to the LOCAL database, and only additive.

## Tasks
- [x] T1  — Amount redaction + interaction log sanitizing (a11c1d1; RED→GREEN, tests + tsc main/worker green)
- [x] T2  — Schema + conversation domain and data layer (e9a199b; RED→GREEN, tests + tsc main/worker green)
- [x] T3  — Portfolio versions + manifesto save metadata (73d3331; RED→GREEN, tests + tsc main/worker green)
- [x] T4  — Tools, prompt, instructions, annotations, wiring; remove the old interview modules (29ea489; RED→GREEN, tests + tsc main/worker green)
- [x] T5  — Admin view (d124d3c; RED→GREEN, tests + tsc main/worker green)
- [x] T6  — Legacy import in migrate + recovery script; verify against the local database (7dcefff; RED→GREEN, tests + tsc main/worker green)

Route: one delegated writer (writer trigger: 2+ non-trivial files).
Forecast: over 400 authored lines. Delivery: ask-on-risk; ask when the user wants to deliver.

## Acceptance
- Saving a manifesto, correcting an answer or replacing a portfolio deletes no earlier content.
- A new session receives earlier questions, answers and topics.
- Refining one section leaves the other four byte-identical.
- All tests and both type checks pass; schema applies twice on local Postgres without errors.

## Progress log
- 2026-12-22: baseline 379 tests + tsc green on `main` (2f6e804). Branch created.
- 2026-12-22: T1–T6 done. 427 tests + tsc main/worker green; `npm run build` and `wrangler deploy --dry-run` OK.
  Local DB: schema applied twice, 11 legacy turns imported then 0. End-to-end check in a rolled-back transaction OK.
  `recover:entrevistas` dry run (local): 19 answers from 3 people; NOT applied.
- Deviations: `mostrar_manifiesto` previews a partial draft over the saved text (it used to blank the other sections);
  `contexto_manifiesto` also returns portfolio weights and `guardar_manifiesto` keeps the previous title.
- Known limits: baseline snapshots of pre-`peso` portfolios lose their proportions, because only amounts existed;
  the manifesto text itself is not redacted (the guidance asks for percentages); writes in one turn are sequential,
  not transactional (the answer is stored first). Rendering and confirmations in ChatGPT/Claude not tested live.
- 2026-12-22: parent review found and fixed two silent losses: the baseline version now derives weights
  from amount-only rows, and an answer to an already closed question fails loudly instead of being dropped.
  RED 2 -> GREEN; 429 tests + tsc main/worker; baseline SQL verified on local Postgres (rolled back).
  Native assessment: high risk, review due. Live check in Claude and ChatGPT pending.
- 2026-12-22: native review of main..d9e0c6f APPROVED and acknowledged, 10 non-blocking findings. All addressed:
  bounded amount regex (a pathological text took 15 s), version retry on simultaneous saves, no version when a
  portfolio did not change, partial saves and failed read-backs reported truthfully, retries recognized,
  recovery skips turns already imported, canonical section order. RED 12 -> GREEN; 441 tests + tsc main/worker;
  new SQL verified on local Postgres (rolled back).
- Known limit (pre-existing): replacing `portfolio_items` is still delete + inserts without a transaction, so two
  simultaneous saves can leave duplicated current rows. History is not affected.
- 2026-12-22: native review of d9e0c6f..a630e8c APPROVED and acknowledged, no blocking findings. Left as is:
  with no pending question, an answer identical to one of the last 3 turns is taken as a retry; two SQL behaviours are
  proven on Postgres by hand, not by the automated suite. The reported `undefined` section cannot happen
  (`parseSections` fills every key). Pending: merge, deploy, live test, production recovery.
