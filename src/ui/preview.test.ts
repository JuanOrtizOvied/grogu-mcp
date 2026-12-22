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

  it('MCP App forwards the proportions flag from the tool result to the panel', () => {
    const html = buildMcpAppHtml();
    // Bridge passes the whole structuredContent (so proporciones travels with posiciones).
    expect(html).toContain('runApp(r && r.structuredContent)');
    expect(html).toContain('__SABBI_PROPORCIONES__');
  });

  it('measures a partial portfolio over 100%, not over what was shared', () => {
    expect(buildMcpAppHtml()).toContain('window.__SABBI_PROPORCIONES__ && SUMA < 100 ? 100 : SUMA');
  });

  it('panel bakes the proportions (%) mode: weights, no-USD amounts, costs "no disponible"', () => {
    const html = buildMcpAppHtml();
    expect(html).toContain('var PROP = !!window.__SABBI_PROPORCIONES__');
    expect(html).toContain('function money');
    expect(html).toContain('function costTxt');
    expect(html).toContain('no disponible');
  });
});
