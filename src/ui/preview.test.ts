import { describe, it, expect } from 'vitest';
import { buildPreviewHtml, buildInjectedPreviewHtml, buildMcpAppHtml } from './panel.js';
import { SAMPLE_POSICIONES } from './samples.js';

describe('panel rendering', () => {
  it('preview serves the SABBI panel running inline (no MCP bridge)', () => {
    const html = buildPreviewHtml();
    expect(html).toContain('view-global');
    expect(html).toContain('setView("global")');
    expect(html).not.toContain('app-with-deps'); // plain browser, no MCP client
  });

  it('injected preview sets the global positions before the app runs', () => {
    const html = buildInjectedPreviewHtml(SAMPLE_POSICIONES);
    expect(html).toContain('window.__SABBI_POSICIONES__ =');
    expect(html).toContain('ETF S&P 500'); // the injected sample data
  });

  it('MCP App holds the app inert and boots it from the tool result', () => {
    const html = buildMcpAppHtml();
    expect(html).toContain('id="__sabbi-app"');
    expect(html).toContain('type="text/plain"');
    expect(html).toContain('ontoolresult');
    expect(html).toContain('app-with-deps.js');
    // The app must NOT auto-run at parse time in the MCP App build.
    expect(html).not.toMatch(/<script>\s*\n\s*\/\/ ---------- Datos/);
  });
});
