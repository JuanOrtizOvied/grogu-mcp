import { describe, it, expect } from 'vitest';
import { buildCanonPreviewHtml, buildCanonAppHtml, loadCanonHtml } from './canon.js';

describe('canon rendering', () => {
  it('preview runs inline with the demo (no MCP bridge)', () => {
    const html = buildCanonPreviewHtml();
    expect(html).toContain('Canon de inversión');
    expect(html).toContain('__renderCanon');
    expect(html).not.toContain('app-with-deps'); // plain browser, no MCP client
  });

  it('MCP App holds the app inert and boots it from the tool result', () => {
    const html = buildCanonAppHtml();
    expect(html).toContain('id="__sabbi-canon-app"');
    expect(html).toContain('type="text/plain"');
    expect(html).toContain('ontoolresult');
    expect(html).toContain('app-with-deps.js');
    expect(html).toContain('version_canon');
    expect(html).toContain('window.__SABBI_CANON__');
  });

  it('shows every status (the SABBI honesty layer) and a legend', () => {
    const html = loadCanonHtml();
    for (const estado of ['CONSENSO', 'TESIS_SABBI', 'CONSENSO_CONDICIONADO', 'ABIERTA', 'CASA_PRODUCTO']) {
      expect(html).toContain(estado);
    }
    expect(html).toContain('Cómo leer cada ficha'); // the legend
    expect(html).toContain('badge-tesis');
  });

  it('shows the note of the result when there are no fichas', () => {
    expect(loadCanonHtml()).toContain('renderFichas(data.candidatos, data.nota)');
  });

  it('presents the flag as a conflict of interest, not as a clash with another ficha', () => {
    const html = loadCanonHtml();
    expect(html).toContain('f.aviso');
    expect(html).not.toContain('en conflicto con otra ficha');
  });
});
