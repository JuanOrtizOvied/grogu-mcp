import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PANEL_HTML } from './ui/panelHtml.generated.js';
import { DASHBOARD_UI } from './mcp/buildServer.js';
import { loadPanelHtml } from './ui/panel.js';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('bundled assets (Workers-safe, no fs)', () => {
  it('generate.ts has no filesystem/import.meta.url template loading', () => {
    const src = read('./excel/generate.ts');
    expect(src).not.toMatch(/fromFileAsync|import\.meta\.url|node:url|node:fs/);
  });

  it('panel.ts has no filesystem/import.meta.url loading', () => {
    const src = read('./ui/panel.ts');
    expect(src).not.toMatch(/readFileSync|import\.meta\.url|node:fs|node:path|node:url/);
  });

  it('loadPanelHtml returns the bundled PANEL_HTML, identical to panel.html', () => {
    expect(loadPanelHtml()).toBe(PANEL_HTML);
    expect(PANEL_HTML).toBe(read('./ui/panel.html'));
  });

  it('DASHBOARD_UI is content-addressed by sha1(PANEL_HTML)[0:10]', () => {
    const hash = createHash('sha1').update(PANEL_HTML).digest('hex').slice(0, 10);
    expect(DASHBOARD_UI).toBe(`ui://grogu/dashboard-${hash}`);
  });
});
