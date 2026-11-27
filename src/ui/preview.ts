import { writeFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildPortfolioView } from '../domain/portfolio.js';
import { DASHBOARD_STYLES, DASHBOARD_SCRIPT } from './dashboard.js';
import { SAMPLE_PORTFOLIOS } from './samples.js';

/**
 * Build a standalone preview page that renders the dashboard design with sample
 * data, WITHOUT the MCP host bridge, so it opens in any browser (file://).
 * It reuses the exact DASHBOARD_STYLES + DASHBOARD_SCRIPT, so what you see here
 * is what Claude renders — editing the design in dashboard.ts updates both.
 */
export function buildPreviewHtml(): string {
  const samples = SAMPLE_PORTFOLIOS.map((s) => ({
    nombre: s.nombre,
    view: buildPortfolioView(s.input),
  }));

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Preview — Dashboard de portafolio</title>
<style>${DASHBOARD_STYLES}
  .preview-bar { max-width: 880px; margin: 0 auto 16px; display: flex; align-items: center; gap: 8px; font-size: 0.85rem; color: var(--muted); }
  .preview-bar select { font: inherit; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--text); }
</style>
</head>
<body>
<div class="preview-bar">
  <label for="sample">Muestra:</label>
  <select id="sample"></select>
  <span>· preview local (sin cliente MCP)</span>
</div>
<main id="root"><div class="empty">Esperando datos del portafolio...</div></main>
<script>${DASHBOARD_SCRIPT}</script>
<script>
  const SAMPLES = ${JSON.stringify(samples)};
  const sel = document.getElementById("sample");
  SAMPLES.forEach((s, i) => {
    const o = document.createElement("option");
    o.value = String(i);
    o.textContent = s.nombre;
    sel.append(o);
  });
  sel.onchange = () => renderDashboard(SAMPLES[Number(sel.value)].view);
  renderDashboard(SAMPLES[0].view);
</script>
</body>
</html>
`;
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const outDir = resolve(here, '../../preview');
  const outFile = resolve(outDir, 'index.html');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outFile, buildPreviewHtml(), 'utf8');
  console.log(`Preview generado: ${outFile}`);

  if (process.platform === 'darwin' && !process.env.NO_OPEN) {
    spawn('open', [outFile], { stdio: 'ignore', detached: true }).unref();
  } else {
    console.log('Abrilo en el navegador para ver el diseño.');
  }
}

// Run only when executed directly (tsx src/ui/preview.ts), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
