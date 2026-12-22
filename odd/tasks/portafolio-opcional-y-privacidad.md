# Feature: portafolio-opcional-y-privacidad

## Objective
First block of the external audit (2026-12-22), before pushing to production: stop storing amounts hidden in
descriptions, separate saving from showing, stop presenting missing data as 0, and make the portfolio an
encouraged but OPTIONAL step of the manifesto.

## Accepted decisions (user, 2026-12-22)
- The portfolio is NOT required for any manifesto step (start, draft, save). It is strongly encouraged first,
  because it shows how the person really invests. No gate, no mandatory confirmation step.
- Invite before the first question, with the benefit and an easy way (main blocks, approximate %, no amounts).
- Remember the answer. After "later", bring it up only when the talk reaches how they invest, or as the single
  invitation after a saved version. After "prefer not to share", never again unless the person does.
- Without a portfolio, `digo_vs_tengo` holds only what the person describes, no invented figures, and the
  contrast stays as an open question. When it arrives later, refine only what it confirms or contradicts.
- Amounts are never stored (so the audit's `monto_usd` is rejected). Nothing else is deleted.
- Record whether the portfolio is complete or partial.

## Design
### P1 Amounts in descriptions
- Redact `d` with `redactarMontos` before persisting items and versions, and in the interaction log for every tool
  that receives `posiciones`. Do NOT redact `n`, `cod`, ticker/ISIN or numeric `min` (public product data).
- The baseline version must redact `d` too: build it in TypeScript instead of SQL (keep weight derivation).
- Redact `d` on read, so rows stored earlier never reach the model or the panel.
- Extend `purge:montos` to the `d` of `portfolio_items`, `portfolio_versions` and `interactions`. Make it dry-run by
  default with counts only; `--apply` writes. Do NOT apply it: cleaning stored data is a separate user decision.
### P2 Save and show
- New `guardar_portafolio` (write, not destructive): positions, optional `completo`; saves and opens the same panel,
  so one call is enough. A failed save is reported, never swallowed. Anonymous: say it was not saved.
- `mostrar_dashboard` becomes read-only: the saved portfolio, or an unsaved preview if positions are sent; the
  text says it is not saved and how to save it.
### P3 Weights
- `a` (USD millions) becomes optional and `peso` (%) is accepted. Every position must use the same one.
  Weights summing up to 100 (0.5 tolerance) are stored as given, not rescaled; above that, reject clearly.
  In weights mode the panel shows proportions and the text never mentions USD.
- `mi_portafolio` returns one list for the model with `peso_pct` instead of an ambiguous `a`.
- `descargar_excel` accepts weights too.
### P4 Missing data
- `ter`, `cus`, `lock` are null when absent, never 0. The panel shows "Sin dato", keeps cost totals over known data
  and says how many positions lack it. Schema: omit when unknown; 0 only when confirmed.
- Liquidity unknown: accept `Sin dato` (tool, reload, panel, horizon average) so nothing is invented for blocks.
- Stored zeros are ambiguous: leave them.
### P5 Optional portfolio in the conversation
- Append-only `manifesto_portfolio_choices` (mas_adelante | prefiere_no_compartir), written through a new optional
  `portafolio` input of `registrar_conversacion`. Usable alone, without an answer.
- `portfolios.completo` and `portfolio_versions.completo` (nullable; ADD COLUMN IF NOT EXISTS).
- `contexto_manifiesto` returns the portfolio state (sin_invitar, mas_adelante, prefiere_no_compartir, parcial,
  completo, sin_confirmar), and flags when the current portfolio is newer than the one behind the manifesto.
  Next-step guidance follows the decisions above; same rules in prompt and server instructions
  (first 512 characters stay self-contained and mention the invitation).

## Out of scope
Rest of the audit: text summaries, remaining voseo in untouched text, hiding `version_*`, draft storage, long field
names, renaming `buscar_producto`, Excel link, admin deletion. Also the internal score.

## Constraints
- Strict TDD (user CLAUDE.md; `npm test`), then `npx tsc --noEmit` on both tsconfigs. `npm run assets` after HTML edits.
- Conventional commits, NO AI attribution. Never stage `.atl/`. No push, no merge. Local database only.
- Client-visible text: neutral "tú", nothing about internal evaluation.

## Tasks
- [x] P1 — Amounts in descriptions (a79a098; RED 11 -> 449 tests + tsc OK)
- [x] P2 + P3 — Save/show split and weights (65969ad; RED 20 -> 464 tests + tsc OK; the `completo` columns landed here)
- [x] P4 — Missing data (fe24441; RED 9 -> 474 tests + tsc OK; the panel script now runs inside the tests)
- [x] P5 — Optional portfolio in the conversation (5f9cb8c; 487 tests + tsc OK; 9 of the 13 new tests observed RED, the other 4 were written together with the code)

Route: one delegated writer (2+ non-trivial files). Forecast: over 400 lines. Delivery: ask-on-risk.

## Acceptance
- No amount written in a description reaches items, versions, log or model.
- Viewing never writes; saving is explicit and reports failures.
- The whole manifesto flow works with no portfolio, and the invitation is not repeated in a new chat.
- 60/30 (partial) is stored as 60/30; missing fees are never shown as 0.

## Progress log
- 2026-12-22: branch from `main` (474b59b), baseline 441 tests. Local evidence of the leak: 18 items and 11 log rows
  whose description mentions an invested amount.
- 2026-12-22: P1–P5 done. 487 tests + tsc main/worker green; `npm run build` leaves no asset changes. Local Postgres:
  schema applied twice; end-to-end check through the real tools in a rolled-back transaction, 15/15 OK, nothing left behind.
  `purge:montos` dry run (local): 157 items, 0 versions, 22 log rows hold an amount. NOT applied.
- Deviations: the weight input is `peso_pct`, not `peso`, so what `mi_portafolio` returns can be sent back; the `completo`
  columns landed with P2; the baseline also uses the legacy `monto` column; fixed on the way: the panel summary always
  said "no disponible" (operator precedence) and the custody list printed "USD" before a percentage.
- Known limits: the Excel still normalizes to 100%, so a partial 60/30 appears as 66.7/33.3; zeros stored earlier stay
  as 0; the panel was exercised by script tests, not looked at in a browser or a real client.
- 2026-12-22: parent review. The Excel no longer scales a partial portfolio given in weights (60/30 stays 60/30),
  in the tool and in the admin download; README updated. RED -> GREEN; 489 tests + tsc main/worker.
- 2026-12-22: native review APPROVED and acknowledged for main..a79a098 and fe24441..d20750f. a79a098..fe24441 exceeds the
  reviewer budget (generated panel asset), so an independent verifier checked it instead and reproduced real defects.
  Fixed, RED 12 -> GREEN, 506 tests + tsc main/worker:
  - account read failure reported as such in every tool; a failed log entry no longer blocks saving;
  - amounts in title, name, theme, market and custodian are redacted (0 of 527 catalog names altered);
  - rates such as 6.909% are no longer taken for amounts, also in the conversation;
  - an earlier "complete" answer survives a save that does not repeat it;
  - panel: no short-term cover claim without data, consistent partial costs, unknown minimum shown as "Sin dato".
- Refuted by code: legacy amounts in the admin Excel (`itemsToPosiciones` ignores them) and a portfolio always flagged as
  newer (`TRACE_EXPR` stores the version on every save).
- Known limit: codes and the numeric product minimum are kept as sent. Browser and live client checks pending.
- 2026-12-22: native review of d20750f..e9bda0f APPROVED and acknowledged, no blocking findings. Residual: a bare figure
  without currency in a short label ("Depto 350000") is kept, because product names contain terms and rates. The purge does
  not clean name/custodian inside `portfolio_versions`; no row needs it, since every version is written already redacted.
  b3bac11 (panel) exceeds the reviewer budget: covered by its behavior tests only. Pending: merge, live check, purge decision.
- 2026-12-22: panel checked in headless Chrome (4 portfolios, 5 views, no script errors) and in the client wrapper with a
  stubbed host (loading, empty, real). Older defects found and fixed, RED 9 -> GREEN, 515 tests + tsc:
  - the demo portfolio appeared when a result took over 4 s or had no positions, and then blocked the real one;
  - detail views opened on demo content (a theme and a custodian the person does not have, with an invented reason);
  - the Excel button sent weights as amounts; a missing expected return showed as 0.00%;
  - clipped total, unreadable notes and selected row, empty cost charts, demo badge and footer on real data.
  Simulated base-100 series are now labelled as not real. Whether to show them at all is a pending user decision.
- The generated panel copy is committed apart (it exceeds the reviewer budget); `bundledAssets.test.ts` proves it equals the source.
- 2026-12-22: native review of e9bda0f..80d2084 (panel source) APPROVED and acknowledged. Its only warning (does the Excel tool
  accept `peso_pct` from the panel?) is answered by a new end-to-end test: 60/30 reaches the template as 60% and 30%.
- Open: the Excel button fails with a technical message when a position has no Sabbi subcategory, which is likely for broad
  blocks ("Inmuebles 60%"). Pending decisions: base-100 series, merge, purge of stored amounts.
- 2026-12-22: user approved hiding the simulated series on real portfolios. Also hidden: annualized return and volatility per
  group, computed from the same simulation. They remain in the built-in demo.
- The Excel tool now uses the same homologation as the admin (underlying, subcategory, name) and names what it could not
  classify; it no longer fails for a product without subcategory. The panel keeps `underlying` so mixed products are split.
  A product with both `sub` and `underlying` is now split by underlying instead of going whole to `sub`.
- 2026-12-22: native review of fdbcb77..5226ba6 APPROVED and acknowledged. Its alignment warning does not apply:
  `buildPortfolioView` maps positions one to one, in order. Merged into local `main` (user approved). Not pushed.
