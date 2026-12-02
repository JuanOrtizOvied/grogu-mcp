import { describe, it, expect } from 'vitest';
import {
  buildManifiestoAppHtml,
  buildManifiestoPreviewHtml,
  manifiestoVersion,
} from './manifiesto.js';

describe('manifiesto version', () => {
  it('exposes a 10-hex content version', () => {
    expect(manifiestoVersion()).toMatch(/^[0-9a-f]{10}$/);
  });

  it('injects the baked version assignment into the MCP App html', () => {
    const html = buildManifiestoAppHtml();
    expect(html).toContain(`window.__SABBI_MANIFIESTO_VERSION__ = ${JSON.stringify(manifiestoVersion())}`);
  });

  it('does not bake a version assignment into the inline preview', () => {
    expect(buildManifiestoPreviewHtml()).not.toContain('window.__SABBI_MANIFIESTO_VERSION__ =');
  });
});
