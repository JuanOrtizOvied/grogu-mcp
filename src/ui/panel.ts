import { createHash } from 'node:crypto';
import type { Posicion } from '../domain/portfolio.js';
import { PANEL_HTML } from './panelHtml.generated.js';

// The SABBI panel design lives in panel.html (edit the design there).
// Its main app <script> is delimited by these markers so we can either run it
// inline (preview) or defer it until MCP data arrives (MCP App).
const APP_START = '<!--SABBI-APP-START-->';
const APP_END = '<!--SABBI-APP-END-->';

/** Panel HTML, bundled at build time from panel.html (see scripts/bundle-assets.mjs). */
export function loadPanelHtml(): string {
  return PANEL_HTML;
}

/**
 * Content version of the panel: a short hash of the raw panel HTML. It is the
 * single source of truth for both the dashboard resource URI and the baked
 * version the running panel compares against the live `version_dashboard` tool
 * to detect a newer deploy. Hashing the RAW html (not the served wrapper) keeps
 * this stable regardless of the MCP App bridge we inject around it.
 */
export function dashboardVersion(): string {
  try {
    return createHash('sha1').update(loadPanelHtml()).digest('hex').slice(0, 10);
  } catch {
    return 'dev';
  }
}

interface AppParts {
  before: string;
  appCode: string;
  after: string;
}

/** Split panel.html around the main app script (the JS between the markers). */
function splitPanel(html: string): AppParts {
  const startIdx = html.indexOf(APP_START);
  const endIdx = html.indexOf(APP_END);
  if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) {
    throw new Error('panel.html: SABBI-APP markers not found');
  }
  const before = html.slice(0, startIdx);
  const block = html.slice(startIdx + APP_START.length, endIdx);
  const after = html.slice(endIdx + APP_END.length);
  const open = block.indexOf('<script>');
  const close = block.lastIndexOf('</script>');
  if (open < 0 || close < 0) throw new Error('panel.html: app <script> not found between markers');
  return { before, appCode: block.slice(open + '<script>'.length, close), after };
}

/**
 * MCP App document: the panel served to Claude. The app script is held inert
 * (type="text/plain") and only executed once the MCP host delivers the tool
 * result (structuredContent.posiciones). A timeout falls back to the demo data
 * so the panel is never blank.
 */
export function buildMcpAppHtml(): string {
  const { before, appCode, after } = splitPanel(loadPanelHtml());
  const bridge = `
<script id="__sabbi-app" type="text/plain">${appCode}</script>
<script>window.__SABBI_DASHBOARD_VERSION__ = ${JSON.stringify(dashboardVersion())};</script>
<script type="module">
  import { App } from "https://unpkg.com/@modelcontextprotocol/ext-apps@1.7.5/dist/src/app-with-deps.js";
  let booted = false;
  function runApp(sc) {
    if (booted) return;
    booted = true;
    const posiciones = sc && sc.posiciones;
    if (sc && sc.proporciones) window.__SABBI_PROPORCIONES__ = true;
    if (posiciones && posiciones.length) window.__SABBI_POSICIONES__ = posiciones;
    (function start() {
      if (!window.Chart) { setTimeout(start, 50); return; } // wait for Chart.js (CDN)
      const code = document.getElementById("__sabbi-app").textContent;
      const s = document.createElement("script");
      s.textContent = code;
      document.body.appendChild(s);
    })();
  }
  const app = new App({ name: "Panel de portafolio", version: "0.1.0" });
  app.ontoolresult = (r) => runApp(r && r.structuredContent);
  await app.connect();
  window.__sabbiApp = app;
  window.__sabbiDownloadExcel = async function () {
    const statusEl = document.getElementById("excel-status");
    const setStatus = (t) => { if (statusEl) statusEl.textContent = t; };
    try {
      const posiciones = (window.__SABBI_POSICIONES__ && window.__SABBI_POSICIONES__.length) ? window.__SABBI_POSICIONES__ : [];
      if (!posiciones.length) { setStatus("No hay posiciones para exportar."); return; }
      setStatus("Generando Excel…");
      const res = await app.callServerTool({ name: "descargar_excel", arguments: { posiciones } });
      if (res && res.isError) {
        const msg = (res.content || []).map((c) => c.text).filter(Boolean).join(" ");
        setStatus("No se pudo generar: " + (msg || "error")); return;
      }
      const sc = res && res.structuredContent;
      let b64 = sc && sc.base64;
      let mime = (sc && sc.mimeType) || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      const filename = (sc && sc.filename) || "portafolio-sabbi.xlsx";
      if (!b64) {
        const r = (res.content || []).find((c) => c.type === "resource" && c.resource && c.resource.blob);
        if (r) { b64 = r.resource.blob; mime = r.resource.mimeType || mime; }
      }
      if (!b64) { setStatus("No se recibió el archivo."); return; }
      const caps = app.getHostCapabilities && app.getHostCapabilities();
      if (caps && caps.downloadFile) {
        await app.downloadFile({ contents: [{ type: "resource", resource: { uri: "file:///" + filename, mimeType: mime, blob: b64 } }] });
      } else {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const blob = new Blob([bytes], { type: mime });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = filename;
        document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(a.href);
      }
      setStatus("Excel descargado.");
    } catch (e) {
      setStatus("Error al descargar: " + (e && e.message ? e.message : e));
    }
  };
  setTimeout(() => runApp(null), 4000); // fallback to the inline demo
</script>`;
  return `${before}${bridge}${after}`;
}

/** Local preview: the panel runs inline with its built-in demo dataset. */
export function buildPreviewHtml(): string {
  return loadPanelHtml();
}

/** Local preview with INJECTED positions, to verify the data-injection path visually. */
export function buildInjectedPreviewHtml(posiciones: Posicion[]): string {
  const injection = `<script>window.__SABBI_POSICIONES__ = ${JSON.stringify(posiciones)};</script>\n${APP_START}`;
  return loadPanelHtml().replace(APP_START, injection);
}
