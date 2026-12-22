import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { EXCEL_ARGS_JS, buildMcpAppHtml, buildPreviewHtml, loadPanelHtml } from './panel.js';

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

describe('panel bridge', () => {
  it('sends weights as weights, so a partial 60/30 keeps its figures in the Excel', () => {
    const args = vm.runInNewContext(`${EXCEL_ARGS_JS}; JSON.stringify([
      sabbiExcelArgs([{ n: 'A', a: 60 }], true), sabbiExcelArgs([{ n: 'A', a: 0.2 }], false)])`);
    expect(JSON.parse(args)).toEqual([
      { posiciones: [{ n: 'A', peso_pct: 60 }] },
      { posiciones: [{ n: 'A', a: 0.2 }] },
    ]);
    expect(buildMcpAppHtml()).toContain(EXCEL_ARGS_JS);
    expect(buildMcpAppHtml()).toContain('sin_clasificar');
  });

  it('never falls back to the demo portfolio inside a client', () => {
    const html = buildMcpAppHtml();
    expect(html).not.toContain('runApp(null)');
    expect(html).toContain('Cargando el portafolio');
    expect(html).toContain('No hay un portafolio para mostrar');
  });
});
