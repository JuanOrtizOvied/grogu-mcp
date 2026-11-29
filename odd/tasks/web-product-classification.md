# ODD feature: web-product-classification

## Objective
Make taxonomy classification apply to products Claude finds on the WEB (not in catalog_product),
so their positions also carry a valid Sabbi leaf `sub` and the Excel works for them.

## Problem / constraint (2026-11-29)
- Catalog products are classified SERVER-SIDE from catalog_product.underlying (feature
  panel-classify-from-underlying). Deterministic.
- WEB products are NOT in the catalog, so the server has no data to classify them. Only Claude
  (which found the product on the web) can classify them into a Sabbi leaf.
- Today Claude does not reliably know the valid leaf ids: the `sub` schema gives one example
  ("pub-rv-us-large") and buscar_producto's web-fallback message says "clasificá con la taxonomía"
  without listing the valid ids. So web products end up with sub=null -> Excel fails for them.

## Approach
Expose the Sabbi taxonomy to Claude and instruct it to classify web products:
- New read-only tool `consultar_taxonomia` (no args): returns all leaves (id, categoria, rubro, sub)
  as human-readable text + structuredContent, so Claude can pick a valid `sub` for any product it
  classifies from the web (or an ambiguous catalog candidate).
- Update buscar_producto's web-fallback / low-confidence messages (catalogSearch.ts) to instruct:
  when you classify a product from the web, assign each position a valid Sabbi leaf `sub` — call
  `consultar_taxonomia` for the list of valid ids.
- Reinforce in the descargar_excel description that unmatched/web products must be classified via
  consultar_taxonomia.
- Honest limitation: web-product classification depends on Claude following the instruction (unlike the
  deterministic catalog path). The server's existing enrichment leaves Claude's `sub` intact (it only
  fills an empty sub for catalog matches), so a Claude-set web `sub` is respected.

## Tasks (TDD)
- [x] T1 + T2 (delegated writer, sonnet; RED before GREEN; build clean; 119 tests pass). Parent spot-check: diff reviewed, build + tests re-run green.
- [x] T1: `consultar_taxonomia` tool in buildServer.ts — returns TAXONOMY (src/domain/taxonomy.ts) as a
      readable list (id — categoria / rubro / sub) in text and as structuredContent { leaves: [...] }.
      Non-UI tool (no _meta.ui). Test: lists the tool; calling it returns all leaf ids (e.g. includes
      'pub-rv-us-large' and 'cash-depositos-mm') and the count matches TAXONOMY.length.
- [x] T2: update catalogSearch.ts not-found + low-confidence messages to tell Claude to classify web
      products with a valid Sabbi `sub` via consultar_taxonomia; reinforce the descargar_excel
      description. Tests: the messages/description mention consultar_taxonomia (and existing tests pass).

## Verification
- `npm run build` + `npm test`. Manual (user): a portfolio with a web-found product classifies and the
  Excel generates.

## Route
Delegated-direct: one writer. TDD strict. Model: sonnet.

## Progress / Evidence
- (starting)
