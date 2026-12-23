import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PANEL_HTML } from './ui/panelHtml.generated.js';
import { MANIFIESTO_HTML } from './ui/manifiestoHtml.generated.js';
import { API_DOCS_HTML } from './ui/apiDocsHtml.generated.js';
import { DASHBOARD_UI, MANIFESTO_UI } from './mcp/buildServer.js';
import { loadPanelHtml } from './ui/panel.js';
import { loadManifiestoHtml } from './ui/manifiesto.js';
import { loadApiDocsHtml } from './ui/apiDocs.js';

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

  it('loadApiDocsHtml returns the bundled API_DOCS_HTML, identical to apiDocs.html', () => {
    expect(loadApiDocsHtml()).toBe(API_DOCS_HTML);
    expect(API_DOCS_HTML).toBe(read('./ui/apiDocs.html'));
  });

  it('apiDocs.ts has no filesystem/import.meta.url loading', () => {
    const src = read('./ui/apiDocs.ts');
    expect(src).not.toMatch(/readFileSync|import\.meta\.url|node:fs|node:path|node:url/);
  });

  it('DASHBOARD_UI is content-addressed by sha1(PANEL_HTML)[0:10]', () => {
    const hash = createHash('sha1').update(PANEL_HTML).digest('hex').slice(0, 10);
    expect(DASHBOARD_UI).toBe(`ui://grogu/dashboard-${hash}`);
  });

  it('manifiesto.ts has no filesystem/import.meta.url loading', () => {
    const src = read('./ui/manifiesto.ts');
    expect(src).not.toMatch(/readFileSync|import\.meta\.url|node:fs|node:path|node:url/);
  });

  it('loadManifiestoHtml returns the bundled MANIFIESTO_HTML, identical to manifiesto.html', () => {
    expect(loadManifiestoHtml()).toBe(MANIFIESTO_HTML);
    expect(MANIFIESTO_HTML).toBe(read('./ui/manifiesto.html'));
  });

  it('MANIFESTO_UI is content-addressed by sha1(MANIFIESTO_HTML)[0:10]', () => {
    const hash = createHash('sha1').update(MANIFIESTO_HTML).digest('hex').slice(0, 10);
    expect(MANIFESTO_UI).toBe(`ui://grogu/manifiesto-${hash}`);
  });
});
