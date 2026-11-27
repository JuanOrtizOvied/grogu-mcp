import { describe, it, expect } from 'vitest';
import { buildPreviewHtml } from './preview.js';

/**
 * The local preview must reuse the SAME design (styles + render) that the MCP App
 * uses, driven with sample data instead of the MCP host bridge. These assertions
 * guard against drift: if the preview stops embedding the shared design, they fail.
 */
describe('buildPreviewHtml', () => {
  const html = buildPreviewHtml();

  it('is a standalone HTML document', () => {
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<main id="root">');
  });

  it('embeds the shared design (styles token + render function)', () => {
    expect(html).toContain('--accent');
    expect(html).toContain('function renderDashboard');
  });

  it('embeds sample portfolio data and renders the first sample', () => {
    expect(html).toContain('AAPL');
    expect(html).toContain('renderDashboard(');
  });

  it('does NOT load the MCP host bridge (works in a plain browser)', () => {
    expect(html).not.toContain('app.connect');
    expect(html).not.toContain('ext-apps');
  });
});
