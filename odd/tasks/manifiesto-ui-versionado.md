# Feature: manifiesto-ui-versionado

## Objective
Give the investment manifesto its own MCP App UI (like the dashboard), store its
content as structured sections (JSON), and keep an immutable version history the
user can view and restore.

## Problem
Today the manifesto is a single prose blob in `manifestos.contenido`, with
`UNIQUE(user_id, name)` + upsert that OVERWRITES on each save. There is no UI and
no history: `version` increments but previous text is lost. The 5-section
structure lives only in the `crear_manifiesto` prompt, never persisted.

## Why
User wants: (1) a dedicated manifesto UI showing its full structure (5 sections),
(2) several versions of the manifesto with view/restore.

## Decisions (approved 2026-12-02)
- Versioning model: **history of immutable snapshots** of one manifesto (NOT
  multiple named manifestos). Restore = append a new version copying the chosen
  snapshot (linear, append-only history).
- Content: **structured sections (JSON)** — fixed 5 sections:
  `filosofia, digo_vs_tengo, me_formo, principios, puntos_ciegos`.
- UI: MCP App resource with content-hashed `resourceUri`, same pattern as the
  dashboard (`mostrar_dashboard`).

## Scope (authorized)
- New append-only table `manifesto_versions` (additive; legacy `manifestos` kept,
  best-effort seeded as v1 with legacy prose preserved in metadata).
- New DB layer in `src/db/manifestos.ts`.
- MCP tools: rework `guardar_manifiesto` (input `secciones` object), `mi_manifiesto`
  (latest, structured); new `historial_manifiesto`, `restaurar_manifiesto`,
  `mostrar_manifiesto` (UI). Update `CREAR_MANIFIESTO_PROMPT` step 4.
- New UI `src/ui/manifiesto.html` + bundle (`scripts/bundle-assets.mjs` emits
  `manifiestoHtml.generated.ts`) + resource registration.

## Out of scope
- Multiple named manifestos, editable/variable section sets, diff UI beyond
  "which sections changed", rich text.

## Constraints
- Cloudflare Workers: no filesystem at runtime (assets bundled to TS modules).
- Auth required (OAuth user) for save/read/restore.
- TDD mode: ENABLED (source: session config). Runner: `vitest` (`npm test`).
- Checks per task: `npm test` (vitest) + `npx tsc -p tsconfig.json`.

## Tasks
- [x] T1 — DB model + layer + tests (route: inline; RED 12 fail → GREEN 160 pass, tsc OK)
  - `manifesto_versions` table in `grogu-schema.sql` (idempotent) + legacy seed. ✓
  - `src/db/manifestos.ts`: `saveManifestoVersion`, `getLatestManifesto`,
    `listManifestoVersions`, `getManifestoVersion`, `restoreManifestoVersion`. ✓
    (old `saveManifesto`/`getManifesto` kept until T2 rewires callers)
  - RED→GREEN in `src/db/manifestos.test.ts` (SQL + params + append semantics). ✓
- [x] T2 — MCP tools + prompt + deps (route: inline; RED→GREEN 154 pass, tsc OK)
  - `PersistenceDeps` reworked (structured save, latest get, list/getVersion/restore);
    `worker.ts` + `buildServer.ts` wiring to the new DB layer. Old prose API removed. ✓
  - `guardar_manifiesto` now takes `secciones`; `mi_manifiesto` returns latest
    structured; new `historial_manifiesto`, `restaurar_manifiesto`. Prompt step 4
    writes the 5 sections to the `secciones` object. ✓
  - Tests updated in `buildServer.test.ts` (listing, anonymous no-identity, prompt). ✓
- [x] T3 — UI panel + bundle + resource (route: inline; GREEN 163 pass, tsc + worker-tsc OK)
  - `src/ui/manifiesto.html` (title, 5 section cards, version list with ver/restaurar),
    self-contained (no Chart.js/fonts). `src/ui/manifiesto.ts` App bootstrap. ✓
  - `scripts/bundle-assets.mjs` emits `manifiestoHtml.generated.ts`. ✓
  - `buildServer.ts`: `MANIFESTO_UI` content-hashed, `mostrar_manifiesto` (App tool
    + resource) and `ver_version_manifiesto` (read a version for the UI's "Ver"). ✓
  - Tests: `manifiesto.preview.test.ts`, `bundledAssets.test.ts`, `buildServer.test.ts`. ✓
  - Note: added `ver_version_manifiesto` beyond the original plan — the approved
    UI preview had a "Ver" action that needs a read-only per-version fetch.

## Acceptance criteria
- Saving twice yields versions 1 and 2, both retrievable; nothing overwritten.
- Restore of vN creates a new latest version with vN content.
- `mi_manifiesto` returns latest structured sections.
- `mostrar_manifiesto` opens a UI showing the 5 sections and the version list.
- `npm test` + `tsc` green.

## Delivery strategy
`ask-on-risk` (default). One work-unit commit per task on branch
`feat/manifiesto-ui-versionado`. Push/PR/merge remain the user's decision.

## Progress log
- 2026-12-02: feature doc created. Next: T1 (RED tests first).
- 2026-12-02: T1 done (66c53f4), T2 done (a1bf55b), T3 done. All checks green
  (163 tests, tsc + worker-tsc). Acceptance criteria met. Remaining: DB migration
  must be applied in prod (`npm run migrate:grogu`) and deploy; both are the
  user's call. Push/PR/merge pending user decision.
