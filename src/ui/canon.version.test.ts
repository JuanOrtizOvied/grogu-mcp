import { describe, it, expect } from 'vitest';
import { buildCanonAppHtml, buildCanonPreviewHtml, canonVersion, loadCanonHtml } from './canon.js';

describe('canon version', () => {
  it('exposes a 10-hex content version', () => {
    expect(canonVersion()).toMatch(/^[0-9a-f]{10}$/);
  });

  it('injects the baked version assignment into the MCP App html', () => {
    const html = buildCanonAppHtml();
    expect(html).toContain(`window.__SABBI_CANON_VERSION__ = ${JSON.stringify(canonVersion())}`);
  });

  it('does not bake a version assignment into the inline preview', () => {
    expect(buildCanonPreviewHtml()).not.toContain('window.__SABBI_CANON_VERSION__ =');
  });
});

describe('canon update banner', () => {
  it('ships the banner element and the version check wiring', () => {
    const html = loadCanonHtml();
    expect(html).toContain('sabbi-canon-update-banner');
    expect(html).toContain('checkCanonVersion');
    expect(html).toContain('version_canon');
  });

  it('guards the check on the MCP app so preview is a no-op', () => {
    expect(loadCanonHtml()).toContain('window.__canonApp');
  });
});
