# Feature: admin-bulk-tokens

## Objective
Bulk-create access tokens from a pasted roster (Nombre<TAB>Apellidos, email optional),
returning every connector URL at once, in the admin UI. User decision: **email is NOT mandatory**.

## Decisions / facts
- Email optional everywhere (schema DROP NOT NULL, identity optional, single form optional).
- Issuer stays admin-only UI (never MCP). Encryption happens in the worker wiring behind
  deps.registerAccessToken(raw, id) — bulk reuses it unchanged.
- Roster lines are TAB-separated; names/apellidos may contain spaces. Optional cols 3=email, 4=empresa.
  Skip a "Nombre/Apellidos" header line. apellidos required (NOT NULL stays); nombre required.

## Tasks
- [x] T1 — email optional: schema migration + accessTokens.ts identity + single-form validation + tests.
- [ ] T2 — bulk: pure roster parser (src/admin/roster.ts) + /admin/tokens/bulk handler + textarea on /admin
      + results page (table of URLs + copy buttons + copy-all textarea + skipped list) + tests.

## Checks
- npm test, tsc main + worker.
- After merge: deploy + `npm run migrate:grogu` (email DROP NOT NULL), then use the admin bulk screen.

## Delivery
ask-on-risk. Branch feat/admin-bulk-tokens. TDD enabled.
