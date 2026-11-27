import { describe, it, expect } from 'vitest';
import { buildMcpAppHtml, buildPreviewHtml, loadPanelHtml } from './panel.js';

describe('panel Excel download button', () => {
  it('MCP App bridge wires the download', () => {
    const html = buildMcpAppHtml();
    expect(html).toContain('__sabbiDownloadExcel');
    expect(html).toContain('callServerTool');
    expect(html).toContain('downloadFile');
    expect(html).toContain('btn-download-excel');
  });

  it('static panel has the button and keeps both SABBI-APP markers', () => {
    for (const html of [loadPanelHtml(), buildPreviewHtml()]) {
      expect(html).toContain('id="btn-download-excel"');
      expect(html).toContain('id="excel-status"');
      expect(html).toContain('<!--SABBI-APP-START-->');
      expect(html).toContain('<!--SABBI-APP-END-->');
    }
  });

  it('markers intact: buildMcpAppHtml does not throw', () => {
    expect(() => buildMcpAppHtml()).not.toThrow();
  });
});
