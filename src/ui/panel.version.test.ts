import { describe, it, expect } from 'vitest';
import { buildMcpAppHtml, buildPreviewHtml, dashboardVersion, loadPanelHtml } from './panel.js';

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

describe('update banner', () => {
  it('ships the banner element and the version check wiring', () => {
    const html = loadPanelHtml();
    expect(html).toContain('sabbi-update-banner');
    expect(html).toContain('checkDashboardVersion');
    expect(html).toContain('version_dashboard');
  });

  it('guards the check on the MCP app so preview is a no-op', () => {
    expect(loadPanelHtml()).toContain('window.__sabbiApp');
  });
});
