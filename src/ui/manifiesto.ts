import { createHash } from 'node:crypto';
import { MANIFIESTO_HTML } from './manifiestoHtml.generated.js';

// The manifesto design lives in manifiesto.html (edit the design there). Its app
// <script> is delimited by these markers so we can run it inline (preview) or defer
// it until the MCP host delivers the tool result.
const APP_START = '<!--SABBI-MANIFIESTO-APP-START-->';
const APP_END = '<!--SABBI-MANIFIESTO-APP-END-->';

/** Manifesto HTML, bundled at build time from manifiesto.html (see scripts/bundle-assets.mjs). */
export function loadManifiestoHtml(): string {
  return MANIFIESTO_HTML;
}

/**
 * Content version of the manifesto panel: short hash of the raw HTML. Single
 * source for MANIFESTO_UI and the baked version the running panel compares
 * against the live `version_manifiesto` tool to detect a newer deploy.
 */
export function manifiestoVersion(): string {
  try {
    return createHash('sha1').update(loadManifiestoHtml()).digest('hex').slice(0, 10);
  } catch {
    return 'dev';
  }
}

interface AppParts {
  before: string;
  appCode: string;
  after: string;
}

function splitManifiesto(html: string): AppParts {
  const startIdx = html.indexOf(APP_START);
  const endIdx = html.indexOf(APP_END);
  if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) {
    throw new Error('manifiesto.html: SABBI-MANIFIESTO-APP markers not found');
  }
  const before = html.slice(0, startIdx);
  const block = html.slice(startIdx + APP_START.length, endIdx);
  const after = html.slice(endIdx + APP_END.length);
  const open = block.indexOf('<script>');
  const close = block.lastIndexOf('</script>');
  if (open < 0 || close < 0) throw new Error('manifiesto.html: app <script> not found between markers');
  return { before, appCode: block.slice(open + '<script>'.length, close), after };
}

/**
 * MCP App document for the manifesto. The app script is inert (type="text/plain")
 * and runs once the host delivers the tool result (structuredContent with
 * `manifiesto` and `versiones`). View/restore call the server tools through the
 * MCP App bridge; a timeout falls back to the inline demo so it is never blank.
 */
export function buildManifiestoAppHtml(): string {
  const { before, appCode, after } = splitManifiesto(loadManifiestoHtml());
  const bridge = `
<script id="__sabbi-manifiesto-app" type="text/plain">${appCode}</script>
<script>window.__SABBI_MANIFIESTO_VERSION__ = ${JSON.stringify(manifiestoVersion())};</script>
<script type="module">
  import { App } from "https://unpkg.com/@modelcontextprotocol/ext-apps@1.7.5/dist/src/app-with-deps.js";
  var booted = false; var lastData = null;
  function setStatus(t) { var s = document.getElementById("m-status"); if (s) s.textContent = t; }
  function render(data) { lastData = data || lastData; if (lastData && window.__renderManifiesto) window.__renderManifiesto(lastData); }
  function runApp(data) {
    if (!booted) {
      booted = true;
      if (data && data.manifiesto) window.__SABBI_MANIFIESTO__ = data.manifiesto;
      var code = document.getElementById("__sabbi-manifiesto-app").textContent;
      var s = document.createElement("script"); s.textContent = code; document.body.appendChild(s);
    }
    if (data) render(data);
  }
  const app = new App({ name: "Manifiesto de inversión", version: "0.1.0" });
  app.ontoolresult = (r) => runApp(r && r.structuredContent);
  await app.connect();
  window.__manifiestoApp = app;
  var back = document.getElementById("m-back");
  if (back) back.addEventListener("click", function () { if (lastData) window.__renderManifiesto(lastData); });
  window.__verVersion = async function (version) {
    try {
      var res = await app.callServerTool({ name: "ver_version_manifiesto", arguments: { version: version } });
      if (res && res.isError) { setStatus("No se pudo ver la versión " + version + "."); return; }
      var sc = res && res.structuredContent;
      if (sc && sc.manifiesto && window.__renderVersionView) window.__renderVersionView(sc.manifiesto);
    } catch (e) { setStatus("Error: " + (e && e.message ? e.message : e)); }
  };
  window.__restaurarVersion = async function (version) {
    try {
      setStatus("Restaurando versión " + version + "…");
      var r = await app.callServerTool({ name: "restaurar_manifiesto", arguments: { version: version } });
      if (r && r.isError) { setStatus("No se pudo restaurar la versión " + version + "."); return; }
      var res = await app.callServerTool({ name: "mostrar_manifiesto", arguments: {} });
      var sc = res && res.structuredContent;
      if (sc) render(sc);
      setStatus("Restauraste la versión " + version + " como la nueva actual.");
    } catch (e) { setStatus("Error: " + (e && e.message ? e.message : e)); }
  };
  setTimeout(() => { if (!booted) runApp(null); }, 4000);
</script>`;
  return `${before}${bridge}${after}`;
}

/** Local preview: the manifesto panel runs inline with its built-in demo content. */
export function buildManifiestoPreviewHtml(): string {
  return loadManifiestoHtml();
}
