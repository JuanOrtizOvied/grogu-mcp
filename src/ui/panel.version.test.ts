import { describe, it, expect } from 'vitest';
import { buildMcpAppHtml, buildPreviewHtml, dashboardVersion } from './panel.js';

describe('dashboard version', () => {
  it('exposes a 10-hex content version', () => {
    expect(dashboardVersion()).toMatch(/^[0-9a-f]{10}$/);
  });

  it('injects the baked version assignment into the MCP App html', () => {
    const html = buildMcpAppHtml();
    expect(html).toContain(`window.__SABBI_DASHBOARD_VERSION__ = ${JSON.stringify(dashboardVersion())}`);
  });

  it('does not bake a version assignment into the inline preview', () => {
    // The preview may READ the global (banner logic) but must never ASSIGN it,
    // so the raw panel content hash stays stable.
    expect(buildPreviewHtml()).not.toContain('window.__SABBI_DASHBOARD_VERSION__ =');
  });
});
