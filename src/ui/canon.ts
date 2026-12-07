import { createHash } from 'node:crypto';
import { CANON_HTML } from './canonHtml.generated.js';

// The canon panel design lives in canon.html (edit the design there). Its app
// <script> is delimited by these markers so we can run it inline (preview) or defer
// it until the MCP host delivers the tool result.
const APP_START = '<!--SABBI-CANON-APP-START-->';
const APP_END = '<!--SABBI-CANON-APP-END-->';

/** Canon HTML, bundled at build time from canon.html (see scripts/bundle-assets.mjs). */
export function loadCanonHtml(): string {
  return CANON_HTML;
}

/**
 * Content version of the canon panel: short hash of the raw HTML. Single source
 * for CANON_UI and the baked version the running panel compares against the live
 * `version_canon` tool to detect a newer deploy.
 */
export function canonVersion(): string {
  try {
    return createHash('sha1').update(loadCanonHtml()).digest('hex').slice(0, 10);
  } catch {
    return 'dev';
  }
}

interface AppParts {
  before: string;
  appCode: string;
  after: string;
}

function splitCanon(html: string): AppParts {
  const startIdx = html.indexOf(APP_START);
  const endIdx = html.indexOf(APP_END);
  if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) {
    throw new Error('canon.html: SABBI-CANON-APP markers not found');
  }
  const before = html.slice(0, startIdx);
  const block = html.slice(startIdx + APP_START.length, endIdx);
  const after = html.slice(endIdx + APP_END.length);
  const open = block.indexOf('<script>');
  const close = block.lastIndexOf('</script>');
  if (open < 0 || close < 0) throw new Error('canon.html: app <script> not found between markers');
  return { before, appCode: block.slice(open + '<script>'.length, close), after };
}

/**
 * MCP App document for the canon. The app script is inert (type="text/plain")
 * and runs once the host delivers the tool result (structuredContent with the
 * CanonSearchResult). A timeout falls back to the inline demo so it is never blank.
 */
export function buildCanonAppHtml(): string {
  const { before, appCode, after } = splitCanon(loadCanonHtml());
  const bridge = `
<script id="__sabbi-canon-app" type="text/plain">${appCode}</script>
<script>window.__SABBI_CANON_VERSION__ = ${JSON.stringify(canonVersion())};</script>
<script type="module">
  import { App } from "https://unpkg.com/@modelcontextprotocol/ext-apps@1.7.5/dist/src/app-with-deps.js";
  var booted = false; var lastData = null;
  function setStatus(t) { var s = document.getElementById("c-status"); if (s) s.textContent = t; }
  function render(data) { lastData = data || lastData; if (lastData && window.__renderCanon) window.__renderCanon(lastData); }
  function runApp(data) {
    if (!booted) {
      booted = true;
      if (data) window.__SABBI_CANON__ = data;
      var code = document.getElementById("__sabbi-canon-app").textContent;
      var s = document.createElement("script"); s.textContent = code; document.body.appendChild(s);
    }
    if (data) render(data);
  }
  const app = new App({ name: "Canon de inversión", version: "0.1.0" });
  app.ontoolresult = (r) => runApp(r && r.structuredContent);
  await app.connect();
  window.__canonApp = app;
  setTimeout(() => { if (!booted) runApp(null); }, 4000);
</script>`;
  return `${before}${bridge}${after}`;
}

/** Local preview: the canon panel runs inline with its built-in demo content. */
export function buildCanonPreviewHtml(): string {
  return loadCanonHtml();
}
