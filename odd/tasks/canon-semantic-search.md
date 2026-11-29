# Feature: canon-semantic-search

## Objective
Add a second data source to grogu-mcp: a semantic search tool over the investment
"canon" (curated investment thinking) stored in the `wan-kenobi-backend` Postgres DB,
returning not just text but the epistemic status of each position.

## Problem / Context
- Separate DB `wan-kenobi-backend` (localhost:5432), tables `canon_documents` + `canon_chunks`.
- `canon_chunks` (127 rows) already has **OpenAI `text-embedding-3-small` (1536-dim)** embeddings
  in column `embedding` (pgvector `vector`), plus `content`, `estado`
  (CONSENSO / TESIS_SABBI / ABIERTA / CONSENSO_CONDICIONADO), `conflicto_flag` (bool),
  and `ficha_metadata` jsonb (keys: dominio, fuentes, contradice, relevancia, uso_agente,
  contraargumento, aplicabilidad_peru).
- Extensions in that DB: `vector` (NO pg_trgm / unaccent).
- Current MCP is single-DB (one pool from DATABASE_URL = boba-fett).

## Why
The canon's value is curated epistemic positions (consensus vs Sabbi's own thesis, with
counterarguments and Peru applicability), meant for an agent to consult. Semantic retrieval
is required because queries are conceptual; the embeddings already exist for exactly this.

## Scope / Decisions (locked)
- Approach: direct Postgres + embed the query in this MCP with OpenAI (Option B, user chosen).
- Embedding model: `text-embedding-3-small` (1536). MUST match the stored vectors or cosine is garbage.
- Second pool from new env var `WAN_KENOBI_DATABASE_URL`; `OPENAI_API_KEY` for query embedding.
- `.env` writes are blocked for the agent by permission rules — user adds the two vars; agent
  provides the exact `.env.example` lines but user edits the files.
- No new npm dependency: use global `fetch` (Node 22) for the OpenAI embeddings endpoint.

## Constraints
- Strict TDD (vitest). Unit tests use fake executor + fake embedder (no network, no DB).
- Live test gated on `WAN_KENOBI_DATABASE_URL` AND `OPENAI_API_KEY` (skipped otherwise), loads dotenv/config.
- English artifacts; neutral Spanish only for user-facing tool `mensaje` (project convention).

## Tool contract: `consultar_canon`
Input: `consulta` (string, required), `limite` (int, default 5), `estado` (optional filter).
Behavior: embed(consulta) -> cosine search over canon_chunks.embedding (`<=>`), top-N.
Output (structuredContent): `{ consulta, candidatos: [{ content, estado, conflicto_flag,
  dominio, contraargumento, contradice, aplicabilidad_peru, score }], mensaje }`.
`mensaje` instructs Claude to respect `estado` (CONSENSO is shared view; TESIS_SABBI is Sabbi's
own thesis, not consensus) and to surface `contraargumento` / conflicto_flag when present.

## Tasks
- [ ] T1: `src/db/canonPool.ts` — lazy pool from WAN_KENOBI_DATABASE_URL + `canonExecutor`; unit test (throws without env).
- [ ] T2: `src/embeddings/openai.ts` — `embed(text, deps?)` -> number[] via fetch to OpenAI, model text-embedding-3-small; injectable fetch; error handling; unit tests.
- [ ] T3: `src/db/canonSearch.ts` — `consultarCanon(exec, embed, opts)` cosine SQL + result shape; unit tests (fakeExec + fakeEmbed): params, score, estado filter, metadata passthrough, empty, validation.
- [ ] T4: wire `consultar_canon` in `src/mcp/buildServer.ts` (+ deps injection like buscarProducto); unit test it registers and returns structuredContent.
- [ ] T5: `src/db/canonSearch.live.test.ts` gated on both env vars; `.env.example` lines provided to user; README note.

## Verification
- `npm run build`
- `npm test` (unit green; live test skipped without env)
- User adds OPENAI_API_KEY + WAN_KENOBI_DATABASE_URL and runs live test to validate real ranking.

## TDD
Mode: enabled (strict). Runner: `npx vitest run`. Source: session config. RED before GREEN per task.

## Route
Delegated-direct writer (2+ non-trivial files). Parent creates doc + verifies.

## Progress / Evidence
- (pending)
