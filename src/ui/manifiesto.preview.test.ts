import { describe, it, expect } from 'vitest';
import { buildManifiestoPreviewHtml, buildManifiestoAppHtml, loadManifiestoHtml } from './manifiesto.js';

describe('manifiesto rendering', () => {
  it('preview runs inline with the demo (no MCP bridge)', () => {
    const html = buildManifiestoPreviewHtml();
    expect(html).toContain('Mi Filosofía de Inversión');
    expect(html).toContain('__renderManifiesto');
    expect(html).not.toContain('app-with-deps'); // plain browser, no MCP client
  });

  it('MCP App holds the app inert and boots it from the tool result', () => {
    const html = buildManifiestoAppHtml();
    expect(html).toContain('id="__sabbi-manifiesto-app"');
    expect(html).toContain('type="text/plain"');
    expect(html).toContain('ontoolresult');
    expect(html).toContain('app-with-deps.js');
    expect(html).toContain('ver_version_manifiesto');
    expect(html).not.toMatch(/restaurar/i); // versions can be read, not restored, from the panel
  });

  it('renders the five canonical section keys', () => {
    const html = loadManifiestoHtml();
    for (const k of ['filosofia', 'digo_vs_tengo', 'me_formo', 'principios', 'puntos_ciegos']) {
      expect(html).toContain(k);
    }
  });
});
