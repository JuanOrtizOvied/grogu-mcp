import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { buildServer, DASHBOARD_UI, DASHBOARD_VERSION, MANIFESTO_UI, MANIFESTO_VERSION, CANON_UI, CANON_VERSION, XLSX_MIME, type ServerDeps } from './buildServer.js';
import type { CatalogSearchResult } from '../db/catalogSearch.js';
import { TAXONOMY } from '../domain/taxonomy.js';
import type { CanonSearchResult } from '../db/canonSearch.js';

/**
 * Integration test of the MCP wiring over an in-memory transport.
 * Verifies the protocol surface (tool listing, tool call, resource read)
 * without starting the HTTP server or needing a real client.
 */
describe('buildServer (MCP wiring)', () => {
  let client: Client;

  beforeAll(async () => {
    const server = buildServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterAll(async () => {
    await client.close();
  });

  it('lists mostrar_dashboard linked to the panel UI resource', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'mostrar_dashboard');
    expect(tool).toBeDefined();
    const meta = tool?._meta as { ui?: { resourceUri?: string } } | undefined;
    expect(meta?.ui?.resourceUri).toBe(DASHBOARD_UI);
  });

  it('mostrar_dashboard ret uses single-schema array items (ChatGPT Apps SDK rejects tuple items)', async () => {
    const { tools } = await client.listTools();
    const schema = tools.find((t) => t.name === 'mostrar_dashboard')?.inputSchema as any;
    const ret = schema.properties.posiciones.items.properties.ret;
    // ret is nullable, so the array branch may sit under anyOf.
    const arr = ret.type === 'array' ? ret : (ret.anyOf ?? []).find((s: any) => s.type === 'array');
    expect(arr).toBeDefined();
    // items MUST be a single schema object, never a tuple (array of schemas).
    expect(Array.isArray(arr.items)).toBe(false);
    expect(arr.items).toMatchObject({ type: 'number' });
  });

  it('render tools carry the ChatGPT Apps SDK alias (openai/outputTemplate) and the standard key', async () => {
    const { tools } = await client.listTools();
    const expected: Record<string, string> = {
      mostrar_dashboard: DASHBOARD_UI,
      mostrar_manifiesto: MANIFESTO_UI,
      mostrar_canon: CANON_UI,
    };
    for (const [name, uri] of Object.entries(expected)) {
      const meta = tools.find((t) => t.name === name)?._meta as
        | { ui?: { resourceUri?: string }; 'openai/outputTemplate'?: string }
        | undefined;
      expect(meta?.['openai/outputTemplate']).toBe(uri); // ChatGPT alias
      expect(meta?.ui?.resourceUri).toBe(uri); // Claude / MCP Apps standard
    }
  });

  it('version_dashboard returns the current content version', async () => {
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'version_dashboard')).toBeDefined();
    const r = await client.callTool({ name: 'version_dashboard', arguments: {} });
    expect(r.isError).toBeFalsy();
    const version = (r.structuredContent as { version?: string } | undefined)?.version;
    expect(version).toBe(DASHBOARD_VERSION);
    expect(version).toMatch(/^[0-9a-f]{10}$/);
    expect(DASHBOARD_UI).toContain(DASHBOARD_VERSION);
  });

  it('version_manifiesto returns the current content version', async () => {
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'version_manifiesto')).toBeDefined();
    const r = await client.callTool({ name: 'version_manifiesto', arguments: {} });
    expect(r.isError).toBeFalsy();
    const version = (r.structuredContent as { version?: string } | undefined)?.version;
    expect(version).toBe(MANIFESTO_VERSION);
    expect(version).toMatch(/^[0-9a-f]{10}$/);
    expect(MANIFESTO_UI).toContain(MANIFESTO_VERSION);
  });

  it('mostrar_manifiesto previews a draft when secciones are provided (no auth needed)', async () => {
    const r = await client.callTool({
      name: 'mostrar_manifiesto',
      arguments: { secciones: { filosofia: 'Preservar capital primero.' }, titulo: 'Borrador' },
    });
    expect(r.isError).toBeFalsy();
    const sc = r.structuredContent as {
      manifiesto?: { titulo: string; secciones: Record<string, string> };
      versiones?: unknown[];
    };
    expect(sc.manifiesto?.titulo).toBe('Borrador');
    expect(sc.manifiesto?.secciones.filosofia).toBe('Preservar capital primero.');
    // Missing sections default to empty strings so the panel still renders all 5.
    expect(sc.manifiesto?.secciones.puntos_ciegos).toBe('');
    expect(sc.versiones).toEqual([]);
    const text = (r.content as Array<{ text?: string }>)[0].text ?? '';
    expect(text.toLowerCase()).toContain('borrador');
  });

  it('callTool returns structuredContent with normalized positions', async () => {
    const result = await client.callTool({
      name: 'mostrar_dashboard',
      arguments: {
        titulo: 'Test',
        posiciones: [
          { n: 'NVIDIA', c: 'Renta variable', a: 600, g: 'EEUU', liq: 'Baja' },
          { n: 'Bono Perú', c: 'Renta fija', a: 400, g: 'Perú', liq: 'Media', ret: [0.06, 0.07] },
        ],
      },
    });
    const sc = result.structuredContent as {
      titulo: string;
      posiciones: Array<{ n: string; ter: number }>;
    };
    expect(sc.titulo).toBe('Test');
    expect(sc.posiciones).toHaveLength(2);
    // Optional fields are normalized with safe defaults for the panel.
    expect(sc.posiciones[0].ter).toBe(0);
    expect(Array.isArray(result.content)).toBe(true);
  });

  it('mostrar_dashboard text invites adding more positions or creating the manifesto next', async () => {
    const result = await client.callTool({
      name: 'mostrar_dashboard',
      arguments: {
        titulo: 'Test',
        posiciones: [{ n: 'NVIDIA', c: 'Renta variable', a: 600, g: 'EEUU', liq: 'Baja' }],
      },
    });
    const texts = (result.content as Array<{ type: string; text?: string }>)
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join(' ');
    // The result must steer the model to ask the user what's next, covering BOTH paths.
    expect(texts).toContain('más posiciones');
    expect(texts).toContain('crear_manifiesto');
  });

  it('lists descargar_excel as a plain (non-UI) tool', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'descargar_excel');
    expect(tool).toBeDefined();
    const meta = tool?._meta as { ui?: unknown } | undefined;
    expect(meta?.ui).toBeUndefined();
  });

  it('descargar_excel returns the xlsx as structuredContent and a resource blob', async () => {
    const result = await client.callTool({
      name: 'descargar_excel',
      arguments: {
        posiciones: [
          { n: 'ETF US', c: 'Renta variable', a: 500, g: 'EEUU', liq: 'Alta', sub: 'pub-rv-us-large' },
          { n: 'Bono Perú', c: 'Renta fija', a: 500, g: 'Perú', liq: 'Media', sub: 'pub-rf-peru' },
        ],
      },
    });
    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as { filename: string; mimeType: string; base64: string };
    expect(sc.mimeType).toBe(XLSX_MIME);
    expect(sc.filename).toBe('portafolio-sabbi.xlsx');
    const bytes = Buffer.from(sc.base64, 'base64');
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const content = result.content as Array<{
      type: string;
      resource?: { blob?: string; mimeType?: string };
    }>;
    const res = content.find((c) => c.type === 'resource');
    expect(res?.resource?.blob).toBe(sc.base64);
    expect(res?.resource?.mimeType).toBe(XLSX_MIME);
  });

  it('descargar_excel reports an error when a position lacks sub', async () => {
    const result = await client.callTool({
      name: 'descargar_excel',
      arguments: {
        posiciones: [{ n: 'ETF US', c: 'Renta variable', a: 500, g: 'EEUU', liq: 'Alta' }],
      },
    });
    expect(result.isError).toBe(true);
  });

  it('descargar_excel returns a clean error (not a zod crash) when sub is null', async () => {
    // The panel forwards NORMALIZED positions, where an unclassified sub is null (not undefined).
    const result = await client.callTool({
      name: 'descargar_excel',
      arguments: {
        posiciones: [{ n: 'ETF US', c: 'Renta variable', a: 500, g: 'EEUU', liq: 'Alta', sub: null }],
      },
    });
    expect(result.isError).toBe(true);
  });

  it('lists buscar_producto as a plain (non-UI) tool', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'buscar_producto');
    expect(tool).toBeDefined();
    const meta = tool?._meta as { ui?: unknown } | undefined;
    expect(meta?.ui).toBeUndefined();
  });

  it('reads the panel resource as an MCP App that defers until data arrives', async () => {
    const { contents } = await client.readResource({ uri: DASHBOARD_UI });
    expect(contents).toHaveLength(1);
    expect(contents[0].mimeType).toBe(RESOURCE_MIME_TYPE);
    const html = String(contents[0].text);
    expect(html).toContain('view-global'); // the SABBI panel markup
    expect(html).toContain('id="__sabbi-app"'); // app held inert until data
    expect(html).toContain('app-with-deps.js'); // MCP App client bridge
  });
});

describe('buscar_producto (injected search)', () => {
  const known: CatalogSearchResult = {
    encontrado: true,
    umbral: 0.95,
    consulta: 'Fondo Alpha',
    score: 1,
    producto: {
      id: 1,
      code: 'P-1',
      name: 'Fondo Alpha',
      ticker_isin: null,
      manager: null,
      asset_class: [{ name: 'Mercados Privados', slugs: ['mercados-privados'], percentage: 100 }],
      geographic_focus: null,
      underlying: null,
      currency: 'USD',
      investment_horizon: null,
    },
    candidatos: [],
    mensaje: 'Producto encontrado en el catálogo con similitud 1.000.',
  };

  async function connect(deps: ServerDeps) {
    const server = buildServer(deps);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), c.connect(ct)]);
    return c;
  }

  it('returns the search result as structuredContent and serializes the product classification into text', async () => {
    const c = await connect({ buscarProducto: async () => known });
    const r = await c.callTool({ name: 'buscar_producto', arguments: { consulta: 'Fondo Alpha' } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual(known);
    const content = r.content as Array<{ type: string; text?: string }>;
    const text = content[0].text ?? '';
    // The model must SEE the classification, not just the confidence message.
    expect(text).toContain(known.mensaje);
    expect(text).toContain('Fondo Alpha');
    expect(text).toContain('Mercados Privados');
    await c.close();
  });

  it('serializes candidates with their classification when nothing meets the threshold', async () => {
    const miss: CatalogSearchResult = {
      encontrado: false,
      umbral: 0.95,
      consulta: 'VOO',
      score: 0.4,
      producto: null,
      candidatos: [
        {
          id: 2,
          code: 'P-2',
          name: 'Vanguard S&P 500',
          ticker_isin: 'VOO',
          manager: 'Vanguard',
          asset_class: [{ name: 'Renta Variable', slugs: ['renta-variable'], percentage: 100 }],
          geographic_focus: 'US',
          underlying: null,
          currency: 'USD',
          investment_horizon: null,
          score: 0.4,
        },
      ],
      mensaje: 'Ningún candidato alcanza el umbral.',
    };
    const c = await connect({ buscarProducto: async () => miss });
    const r = await c.callTool({ name: 'buscar_producto', arguments: { consulta: 'VOO' } });
    const text = (r.content as Array<{ text?: string }>)[0].text ?? '';
    expect(text).toContain(miss.mensaje);
    expect(text).toContain('Vanguard S&P 500');
    expect(text).toContain('Renta Variable');
    await c.close();
  });

  it('reports isError when the search throws', async () => {
    const c = await connect({
      buscarProducto: async () => {
        throw new Error('boom');
      },
    });
    const r = await c.callTool({ name: 'buscar_producto', arguments: { consulta: 'x' } });
    expect(r.isError).toBe(true);
    await c.close();
  });
});

describe('consultar_canon (injected search)', () => {
  const canon: CanonSearchResult = {
    consulta: 'asset allocation',
    candidatos: [
      {
        content: 'texto',
        estado: 'TESIS_SABBI',
        conflicto_flag: true,
        score: 0.9,
        dominio: 'asignacion',
        contraargumento: 'ca',
        contradice: null,
        aplicabilidad_peru: null,
      },
    ],
    mensaje: 'Se encontraron 1 fichas.',
  };

  async function connect(deps: ServerDeps) {
    const server = buildServer(deps);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), c.connect(ct)]);
    return c;
  }

  it('registers the tool and returns structuredContent', async () => {
    const c = await connect({ consultarCanon: async () => canon });
    const { tools } = await c.listTools();
    expect(tools.some((t) => t.name === 'consultar_canon')).toBe(true);
    const r = await c.callTool({ name: 'consultar_canon', arguments: { consulta: 'asset allocation' } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual(canon);
    const text = (r.content as Array<{ text?: string }>)[0].text ?? '';
    // The model must SEE each ficha's text, status and counterargument, not just the count.
    expect(text).toContain(canon.mensaje);
    expect(text).toContain('texto');
    expect(text).toContain('TESIS_SABBI');
    expect(text).toContain('ca');
    await c.close();
  });

  it('reports isError when the search throws', async () => {
    const c = await connect({
      consultarCanon: async () => {
        throw new Error('boom');
      },
    });
    const r = await c.callTool({ name: 'consultar_canon', arguments: { consulta: 'x' } });
    expect(r.isError).toBe(true);
    await c.close();
  });

  it('mostrar_canon is an App tool that opens the canon panel and returns the result', async () => {
    const c = await connect({ consultarCanon: async () => canon });
    const { tools } = await c.listTools();
    const tool = tools.find((t) => t.name === 'mostrar_canon');
    expect(tool).toBeTruthy();
    const meta = tool?._meta as { ui?: { resourceUri?: string } } | undefined;
    expect(meta?.ui?.resourceUri).toBe(CANON_UI);
    const r = await c.callTool({ name: 'mostrar_canon', arguments: { consulta: 'asset allocation' } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual(canon);
    await c.close();
  });

  it('version_canon returns the current content version and the URI embeds it', async () => {
    const c = await connect({ consultarCanon: async () => canon });
    const { tools } = await c.listTools();
    expect(tools.find((t) => t.name === 'version_canon')).toBeDefined();
    const r = await c.callTool({ name: 'version_canon', arguments: {} });
    expect((r.structuredContent as { version?: string }).version).toBe(CANON_VERSION);
    expect(CANON_UI).toContain(CANON_VERSION);
    await c.close();
  });
});

describe('mostrar_dashboard series-return enrichment', () => {
  async function connect(deps: ServerDeps) {
    const server = buildServer(deps);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), c.connect(ct)]);
    return c;
  }
  const args = {
    posiciones: [{ n: 'Fondo Alpha', c: 'Renta variable', a: 5, g: 'EEUU', liq: 'Alta', ret: [0.01, 0.02] }],
  };
  const retOf = (r: { structuredContent?: unknown }) =>
    (r.structuredContent as { posiciones: Array<{ ret: [number, number] | null }> }).posiciones[0].ret;

  it('overrides ret with the series return', async () => {
    const c = await connect({ getSeriesReturn: async () => ({ return_min: 0.1, return_max: 0.12, score: 0.9 }) });
    const r = await c.callTool({ name: 'mostrar_dashboard', arguments: args });
    expect(retOf(r)).toEqual([0.1, 0.12]);
    await c.close();
  });

  it('keeps the input ret when there is no match', async () => {
    const c = await connect({ getSeriesReturn: async () => null });
    const r = await c.callTool({ name: 'mostrar_dashboard', arguments: args });
    expect(retOf(r)).toEqual([0.01, 0.02]);
    await c.close();
  });

  it('still returns a normal result when the lookup throws', async () => {
    const c = await connect({
      getSeriesReturn: async () => {
        throw new Error('db down');
      },
    });
    const r = await c.callTool({ name: 'mostrar_dashboard', arguments: args });
    expect(r.isError).toBeFalsy();
    expect(retOf(r)).toEqual([0.01, 0.02]);
    await c.close();
  });
});

describe('mostrar_dashboard sub classification from underlying', () => {
  async function connect(deps: ServerDeps) {
    const server = buildServer(deps);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), c.connect(ct)]);
    return c;
  }
  const pos = { n: 'Fondo Alpha', c: 'Renta variable', a: 5, g: 'EEUU', liq: 'Alta', ret: [0.01, 0.02] };
  const subOf = (r: { structuredContent?: unknown }) =>
    (r.structuredContent as { posiciones: Array<{ sub?: string | null }> }).posiciones[0].sub;

  it('fills sub from getLeaf when unclassified', async () => {
    const c = await connect({ getLeaf: async () => 'pub-rv-us-large' });
    const r = await c.callTool({ name: 'mostrar_dashboard', arguments: { posiciones: [pos] } });
    expect(subOf(r)).toBe('pub-rv-us-large');
    await c.close();
  });

  it('does not overwrite an already valid sub', async () => {
    const c = await connect({ getLeaf: async () => 'pub-rv-us-large' });
    const r = await c.callTool({
      name: 'mostrar_dashboard',
      arguments: { posiciones: [{ ...pos, sub: 'pub-rf-peru' }] },
    });
    expect(subOf(r)).toBe('pub-rf-peru');
    await c.close();
  });

  it('still returns a normal result when getLeaf throws', async () => {
    const c = await connect({
      getLeaf: async () => {
        throw new Error('db down');
      },
    });
    const r = await c.callTool({ name: 'mostrar_dashboard', arguments: { posiciones: [pos] } });
    expect(r.isError).toBeFalsy();
    await c.close();
  });
});

describe('mi_portafolio + anonymous persistence', () => {
  const persistence = {
    upsertUser: vi.fn(async () => ({ id: 'u1' })),
    logInteraction: vi.fn(async () => undefined),
    savePortfolio: vi.fn(async () => ({})),
    getPortfolio: vi.fn(async () => null),
    saveManifesto: vi.fn(async () => ({ manifestoId: 'm1', version: 1 })),
    getManifesto: vi.fn(async () => null),
    listManifestoVersions: vi.fn(async () => []),
    getManifestoVersion: vi.fn(async () => null),
    restoreManifesto: vi.fn(async () => ({ version: 2 })),
    getInterview: vi.fn(async () => null),
    saveInterview: vi.fn(async () => ({ answers: [], pending: null, updatedAt: 't' })),
    resetInterview: vi.fn(async () => undefined),
  };

  async function connect() {
    const server = buildServer({ persistence });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), c.connect(ct)]);
    return c;
  }

  it('registers mi_portafolio', async () => {
    const c = await connect();
    const { tools } = await c.listTools();
    expect(tools.some((t) => t.name === 'mi_portafolio')).toBe(true);
    await c.close();
  });

  it('registers entrevista_manifiesto with the adaptive input contract and is anonymous-safe', async () => {
    const c = await connect();
    const { tools } = await c.listTools();
    const tool = tools.find((t) => t.name === 'entrevista_manifiesto');
    expect(tool).toBeTruthy();
    // Hybrid contract: Claude authors the question (siguiente_pregunta + seccion), server records the answer.
    const props = (tool!.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
    expect(Object.keys(props).sort()).toEqual(['respuesta', 'seccion', 'siguiente_pregunta']);
    const r = await c.callTool({ name: 'entrevista_manifiesto', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect((r.content as Array<{ text?: string }>)[0].text).toContain('no está autenticado');
    await c.close();
  });

  it('mostrar_dashboard without posiciones returns a helpful message (no crash)', async () => {
    const c = await connect();
    const r = await c.callTool({ name: 'mostrar_dashboard', arguments: {} });
    expect(r.isError).toBeFalsy();
    const text = (r.content as Array<{ text?: string }>)[0].text ?? '';
    expect(text.toLowerCase()).toMatch(/posiciones|sesión|inicia/);
    expect(persistence.savePortfolio).not.toHaveBeenCalled();
    await c.close();
  });

  it('anonymous calls keep working and never touch persistence', async () => {
    const c = await connect();
    const d = await c.callTool({
      name: 'mostrar_dashboard',
      arguments: { posiciones: [{ n: 'X', c: 'Renta variable', a: 1, g: 'EEUU', liq: 'Alta' }] },
    });
    expect(d.isError).toBeFalsy();
    // Fresh positions are shown with real amounts, not the proportions-only reload mode.
    expect((d.structuredContent as { proporciones?: boolean }).proporciones).toBe(false);
    const m = await c.callTool({ name: 'mi_portafolio', arguments: {} });
    expect(m.isError).toBeFalsy();
    expect((m.content as Array<{ text?: string }>)[0].text).toContain('no está autenticado');
    for (const fn of Object.values(persistence)) expect(fn).not.toHaveBeenCalled();
    await c.close();
  });
});

describe('consultar_taxonomia', () => {
  async function connectDefault() {
    const server = buildServer();
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), c.connect(ct)]);
    return c;
  }

  it('is listed as a non-UI tool', async () => {
    const c = await connectDefault();
    const { tools } = await c.listTools();
    const tool = tools.find((t) => t.name === 'consultar_taxonomia');
    expect(tool).toBeDefined();
    const meta = tool?._meta as { ui?: unknown } | undefined;
    expect(meta?.ui).toBeUndefined();
    await c.close();
  });

  it('returns every taxonomy leaf with its id', async () => {
    const c = await connectDefault();
    const r = await c.callTool({ name: 'consultar_taxonomia', arguments: {} });
    const leaves = (r.structuredContent as { leaves: Array<{ id: string }> }).leaves;
    expect(leaves).toHaveLength(TAXONOMY.length);
    const ids = leaves.map((l) => l.id);
    expect(ids).toContain('pub-rv-us-large');
    expect(ids).toContain('cash-depositos-mm');
    await c.close();
  });
});

describe('manifesto tools, prompt and instructions', () => {
  const NO_IDENTITY = 'No hay identidad disponible: el usuario no está autenticado.';
  let client: Client;

  beforeAll(async () => {
    const server = buildServer();
    const [ct, st] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
  });

  afterAll(async () => {
    await client.close();
  });

  const SECC = {
    filosofia: 'f',
    digo_vs_tengo: 'd',
    me_formo: 'm',
    principios: 'p',
    puntos_ciegos: 'c',
  };

  it('lists the manifesto tools (save, read, history, restore, view, show)', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain('guardar_manifiesto');
    expect(names).toContain('mi_manifiesto');
    expect(names).toContain('historial_manifiesto');
    expect(names).toContain('restaurar_manifiesto');
    expect(names).toContain('ver_version_manifiesto');
    expect(names).toContain('mostrar_manifiesto');
  });

  it('mostrar_manifiesto is a UI tool bound to the manifesto resource', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'mostrar_manifiesto');
    const meta = tool?._meta as { ui?: { resourceUri?: string } } | undefined;
    expect(meta?.ui?.resourceUri).toMatch(/^ui:\/\/grogu\/manifiesto-/);
  });

  it('ver_version_manifiesto returns the no-identity message when anonymous', async () => {
    const r = await client.callTool({ name: 'ver_version_manifiesto', arguments: { version: 1 } });
    expect((r.content as Array<{ text?: string }>)[0].text).toBe(NO_IDENTITY);
  });

  it('mostrar_manifiesto returns the no-identity message when anonymous', async () => {
    const r = await client.callTool({ name: 'mostrar_manifiesto', arguments: {} });
    expect((r.content as Array<{ text?: string }>)[0].text).toBe(NO_IDENTITY);
  });

  it('mi_manifiesto returns the no-identity message when anonymous', async () => {
    const r = await client.callTool({ name: 'mi_manifiesto', arguments: {} });
    expect((r.content as Array<{ text?: string }>)[0].text).toBe(NO_IDENTITY);
  });

  it('guardar_manifiesto accepts structured sections and returns no-identity when anonymous', async () => {
    const r = await client.callTool({ name: 'guardar_manifiesto', arguments: { secciones: SECC } });
    expect(r.isError).toBeFalsy();
    expect((r.content as Array<{ text?: string }>)[0].text).toBe(NO_IDENTITY);
  });

  it('historial_manifiesto returns the no-identity message when anonymous', async () => {
    const r = await client.callTool({ name: 'historial_manifiesto', arguments: {} });
    expect((r.content as Array<{ text?: string }>)[0].text).toBe(NO_IDENTITY);
  });

  it('restaurar_manifiesto returns the no-identity message when anonymous', async () => {
    const r = await client.callTool({ name: 'restaurar_manifiesto', arguments: { version: 1 } });
    expect((r.content as Array<{ text?: string }>)[0].text).toBe(NO_IDENTITY);
  });

  it('exposes the crear_manifiesto prompt that writes structured sections', async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.some((p) => p.name === 'crear_manifiesto')).toBe(true);
    const p = await client.getPrompt({ name: 'crear_manifiesto' });
    const content = p.messages[0].content as { type: string; text: string };
    expect(content.text).toContain('Mi Filosofía de Inversión');
    expect(content.text).toContain('secciones');
    // Tool-driven: the prompt must drive the interview one question at a time and
    // preview the draft in the panel before saving.
    expect(content.text).toContain('entrevista_manifiesto');
    expect(content.text).toContain('mostrar_manifiesto');
    expect(content.text.toLowerCase()).toContain('una pregunta a la vez');
    // Hybrid: Claude authors adaptive questions (siguiente_pregunta + seccion), guided by coverage.
    expect(content.text).toContain('siguiente_pregunta');
    expect(content.text).toContain('seccion');
    expect(content.text.toLowerCase()).toContain('adaptativa');
    expect(content.text.toLowerCase()).toContain('faltantes');
  });

  it('exposes server instructions that order portfolio before manifesto', () => {
    const ins = client.getInstructions();
    expect(typeof ins).toBe('string');
    expect(ins).toContain('manifiesto');
    expect(ins).toContain('mostrar_dashboard');
  });
});

describe('mostrar_dashboard enriches Clase/Tema from boba (asset_class/underlying)', () => {
  async function dashboardWith(
    getClasificacion: ServerDeps['getClasificacion'],
    posiciones: Array<Record<string, unknown>>,
  ) {
    const server = buildServer({ getClasificacion });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    const result = await client.callTool({ name: 'mostrar_dashboard', arguments: { posiciones } });
    await client.close();
    return (result.structuredContent as {
      posiciones: Array<{ claseDetalle: string | null; temaDetalle: string | null; cod: string }>;
    }).posiciones;
  }

  it('sets claseDetalle/temaDetalle from the formatted breakdowns, matched by code', async () => {
    const calls: Array<{ code?: string | null; name?: string | null }> = [];
    const getClasificacion: ServerDeps['getClasificacion'] = async (q) => {
      calls.push(q);
      return {
        asset_class: [
          { name: 'Mercados Privados', percentage: 80.2 },
          { name: 'Club Deals', percentage: 19.8 },
        ],
        underlying: [
          { name: 'Private Credit Senior', percentage: 32.4 },
          { name: 'Private Equity', percentage: 19.9 },
        ],
      };
    };
    const pos = await dashboardWith(getClasificacion, [
      { n: 'Sabbi Oportunidad', c: 'Fondos alternativos', a: 180, g: 'Global', liq: 'Baja', cod: 'BD-00237' },
    ]);
    expect(calls[0]).toMatchObject({ code: 'BD-00237', name: 'Sabbi Oportunidad' });
    expect(pos[0].claseDetalle).toBe('Mercados Privados 80.2%, Club Deals 19.8%');
    expect(pos[0].temaDetalle).toBe('Private Credit Senior 32.4%, Private Equity 19.9%');
  });

  it('leaves claseDetalle/temaDetalle null when boba has no match', async () => {
    const pos = await dashboardWith(async () => null, [
      { n: 'Activo fuera del catálogo', c: 'Renta variable', a: 100, g: 'EEUU', liq: 'Media' },
    ]);
    expect(pos[0].claseDetalle).toBeNull();
    expect(pos[0].temaDetalle).toBeNull();
  });

  it('is best-effort: a lookup failure never breaks the dashboard', async () => {
    const pos = await dashboardWith(
      async () => {
        throw new Error('boba down');
      },
      [{ n: 'NVIDIA', c: 'Renta variable', a: 600, g: 'EEUU', liq: 'Baja' }],
    );
    expect(pos[0].claseDetalle).toBeNull();
    expect(pos[0].temaDetalle).toBeNull();
  });
});
