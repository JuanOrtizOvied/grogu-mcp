import { API_DOCS_HTML } from './apiDocsHtml.generated.js';

/**
 * Public API reference, bundled at build time from apiDocs.html
 * (see scripts/bundle-assets.mjs). Served, with no auth, at GET /api/docs.
 */
export function loadApiDocsHtml(): string {
  return API_DOCS_HTML;
}
