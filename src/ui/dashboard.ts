// Dashboard design (single source of truth).
// - DASHBOARD_STYLES and DASHBOARD_SCRIPT are the shared design (CSS + render logic).
// - DASHBOARD_HTML is the MCP App: shared design + the MCP host bridge.
// - The local preview (./preview.ts) reuses the same STYLES + SCRIPT with sample data.
// Edit the design here; both the MCP App and the preview update together.

/** CSS for the dashboard (without the <style> tag). */
export const DASHBOARD_STYLES = `
  :root {
    --bg: #f6f7f9;
    --surface: #ffffff;
    --text: #1b1f27;
    --muted: #6a7280;
    --border: #e3e6eb;
    --accent: #3b6fd4;
    --bar-track: #e9ecf1;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #14171c;
      --surface: #1d2127;
      --text: #e8ebf0;
      --muted: #9aa3b0;
      --border: #2c313a;
      --accent: #6b9bf2;
      --bar-track: #2a2f38;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 16px;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    line-height: 1.4;
  }
  main { max-width: 880px; margin: 0 auto; }
  header { margin-bottom: 16px; }
  h1 { margin: 0; font-size: 1rem; font-weight: 600; color: var(--muted); }
  .total { font-size: 2.2rem; font-weight: 700; margin-top: 4px; word-break: break-word; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px; }
  .kpi-label { font-size: 0.8rem; color: var(--muted); }
  .kpi-value { font-size: 1.4rem; font-weight: 600; margin-top: 2px; }
  h2 { margin: 0 0 12px; font-size: 1rem; }
  section { margin-bottom: 16px; }
  .bar-row { margin-bottom: 12px; }
  .bar-head { display: flex; justify-content: space-between; gap: 8px; font-size: 0.9rem; margin-bottom: 4px; }
  .bar-head span:first-child { font-weight: 500; overflow-wrap: anywhere; }
  .bar-head span:last-child { color: var(--muted); white-space: nowrap; }
  .bar-track { height: 10px; background: var(--bar-track); border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; background: var(--accent); border-radius: 999px; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 500; font-size: 0.8rem; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  .empty { text-align: center; color: var(--muted); padding: 48px 0; }
`;

/**
 * Render logic as a browser script string. Defines a global `renderDashboard(view)`
 * that paints a PortfolioView (or an empty state when view is null) into #root.
 * Pure DOM building with textContent, so it is XSS-safe.
 */
export const DASHBOARD_SCRIPT = `
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderDashboard(view) {
    const root = document.getElementById("root");
    root.replaceChildren();
    if (!view) {
      root.append(el("div", "empty", "Esperando datos del portafolio..."));
      return;
    }
    const money = (n) => {
      try {
        return new Intl.NumberFormat("es", { style: "currency", currency: view.moneda }).format(n);
      } catch {
        return n.toLocaleString("es") + " " + view.moneda;
      }
    };
    const pct = (n) => n.toLocaleString("es", { maximumFractionDigits: 2 }) + "%";

    const header = el("header");
    header.append(el("h1", "", view.titulo), el("div", "total", money(view.total)));

    const kpis = el("div", "kpis");
    for (const [label, value] of [
      ["Total invertido", money(view.total)],
      ["N.º de posiciones", String(view.cantidad)],
      ["N.º de categorías", String(view.porCategoria.length)],
    ]) {
      const card = el("div", "card");
      card.append(el("div", "kpi-label", label), el("div", "kpi-value", value));
      kpis.append(card);
    }

    const alloc = el("section", "card");
    alloc.append(el("h2", "", "Asignación por categoría"));
    for (const c of view.porCategoria) {
      const row = el("div", "bar-row");
      const head = el("div", "bar-head");
      head.append(el("span", "", c.categoria), el("span", "", pct(c.porcentaje) + " · " + money(c.monto)));
      const track = el("div", "bar-track");
      const fill = el("div", "bar-fill");
      fill.style.width = Math.min(100, Math.max(0, c.porcentaje)) + "%";
      track.append(fill);
      row.append(head, track);
      alloc.append(row);
    }

    const positions = el("section", "card");
    positions.append(el("h2", "", "Posiciones"));
    const wrap = el("div", "table-wrap");
    const table = el("table");
    const thead = el("thead");
    const hr = el("tr");
    [["Etiqueta", ""], ["Categoría", ""], ["Monto", "num"], ["%", "num"]].forEach(([t, cls]) =>
      hr.append(el("th", cls, t)));
    thead.append(hr);
    const tbody = el("tbody");
    for (const p of view.posiciones) {
      const tr = el("tr");
      tr.append(el("td", "", p.etiqueta), el("td", "", p.categoria),
        el("td", "num", money(p.monto)), el("td", "num", pct(p.porcentaje)));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    positions.append(wrap);

    root.append(header, kpis, alloc, positions);
  }
`;

/** The MCP App document: shared design + the MCP host bridge (reads structuredContent). */
export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Dashboard de portafolio</title>
<style>${DASHBOARD_STYLES}</style>
</head>
<body>
<main id="root"><div class="empty">Esperando datos del portafolio...</div></main>
<script>${DASHBOARD_SCRIPT}</script>
<script type="module">
  import { App } from "https://unpkg.com/@modelcontextprotocol/ext-apps@1.7.5/dist/src/app-with-deps.js";
  const app = new App({ name: "Dashboard de portafolio", version: "0.1.0" });
  // Set the handler before connect() so the first tool result is not missed.
  app.ontoolresult = (result) => renderDashboard(result.structuredContent ?? null);
  await app.connect();
</script>
</body>
</html>
`;
