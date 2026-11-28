import { writeFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildPreviewHtml, buildInjectedPreviewHtml } from './panel.js';
import { SAMPLE_POSICIONES } from './samples.js';

// Local preview of the SABBI panel, without the MCP host, so you can iterate the
// design in a normal browser. Two files:
//   index.html    - the panel with its built-in demo dataset (the rich view)
//   injected.html - the panel driven by injected positions (the tool data path)

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const outDir = resolve(here, '../../preview');
  mkdirSync(outDir, { recursive: true });

  const demoFile = resolve(outDir, 'index.html');
  const injectedFile = resolve(outDir, 'injected.html');
  writeFileSync(demoFile, buildPreviewHtml(), 'utf8');
  writeFileSync(injectedFile, buildInjectedPreviewHtml(SAMPLE_POSICIONES), 'utf8');
  console.log(`Preview (demo):      ${demoFile}`);
  console.log(`Preview (inyectado): ${injectedFile}`);

  if (process.platform === 'darwin' && !process.env.NO_OPEN) {
    spawn('open', [demoFile], { stdio: 'ignore', detached: true }).unref();
  } else {
    console.log('Abrí los archivos en el navegador para ver el diseño.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
