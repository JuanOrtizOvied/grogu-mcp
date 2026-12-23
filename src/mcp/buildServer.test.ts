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
import { temaDeHerramienta } from '../domain/interacciones.js';
import { resumenCanon, type PersistenceDeps } from './userContext.js';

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
      posiciones: Array<{ n: string; ter: number | null }>;
    };
    expect(sc.titulo).toBe('Test');
    expect(sc.posiciones).toHaveLength(2);
    // Optional fields are always present for the panel; a missing fee is null, never 0.
    expect(sc.posiciones[0].ter).toBeNull();
    expect(Array.isArray(result.content)).toBe(true);
  });

  it('guardar_portafolio text invites adding more positions or creating the manifesto next', async () => {
    const result = await client.callTool({
      name: 'guardar_portafolio',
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
    expect(texts).toContain('contexto_manifiesto');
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
        aviso: 'Conflicto de interés: prueba.',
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
    expect(text).toContain('Aviso: Conflicto de interés: prueba.');
    await c.close();
  });

  it.each(['consultar_canon', 'mostrar_canon'])('%s tells the model why there are no fichas', async (name) => {
    const vacio: CanonSearchResult = { consulta: 'q', candidatos: [], motivo: 'asesoria', nota: 'NOTA FIJA', mensaje: 'Di esto: NOTA FIJA' };
    const c = await connect({ consultarCanon: async () => vacio });
    const r = await c.callTool({ name, arguments: { consulta: 'q' } });
    expect((r.content as Array<{ text?: string }>)[0].text).toBe('Di esto: NOTA FIJA');
    expect(r.structuredContent).toEqual(vacio);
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
    logInteraction: vi.fn(async () => null),
    saveInteractionResult: vi.fn(async () => undefined),
    savePortfolio: vi.fn(async () => ({})),
    getPortfolio: vi.fn(async () => null),
    saveManifesto: vi.fn(async () => ({ manifestoId: 'm1', version: 1 })),
    getManifesto: vi.fn(async () => null),
    listManifestoVersions: vi.fn(async () => []),
    getManifestoVersion: vi.fn(async () => null),
    getConversation: vi.fn(async () => ({ turnos: [], temas: [] })),
    applyTurnPlan: vi.fn(async () => undefined),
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

  it('lists the manifesto tools (save, read, history, view, show) and no restore', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain('guardar_manifiesto');
    expect(names).toContain('mi_manifiesto');
    expect(names).toContain('historial_manifiesto');
    expect(names).not.toContain('restaurar_manifiesto');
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

  it('exposes the crear_manifiesto prompt that writes structured sections', async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.some((p) => p.name === 'crear_manifiesto')).toBe(true);
    const p = await client.getPrompt({ name: 'crear_manifiesto' });
    const content = p.messages[0].content as { type: string; text: string };
    expect(content.text).toContain('Mi Filosofía de Inversión');
    expect(content.text).toContain('secciones');
    expect(content.text).toContain('contexto_manifiesto');
    expect(content.text).toContain('registrar_conversacion');
    expect(content.text).toContain('mostrar_manifiesto');
    expect(content.text).toMatch(/sin portafolio/i);
  });

  it('exposes server instructions that order portfolio before manifesto', () => {
    const ins = client.getInstructions();
    expect(typeof ins).toBe('string');
    expect(ins).toContain('manifiesto');
    expect(ins).toContain('guardar_portafolio');
    // ChatGPT asks for the first 512 characters to stand on their own.
    const head = ins!.slice(0, 512);
    expect(head).toContain('guardar_portafolio');
    expect(head).toContain('contexto_manifiesto');
    expect(head).toContain('registrar_conversacion');
    expect(head).toMatch(/una sola pregunta/i);
    expect(head).toMatch(/portafolio[^.]*opcional/i);
    expect(head).toMatch(/ni inventes datos/);
  });

  it('declares on every tool whether it only reads (clients ask to confirm the ones that do not)', async () => {
    const { tools } = await client.listTools();
    const soloLectura = tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name);
    const escriben = tools.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name);
    expect(soloLectura.length + escriben.length).toBe(tools.length);
    expect(escriben.sort()).toEqual([
      'guardar_manifiesto',
      'guardar_portafolio',
      'registrar_conversacion',
    ]);
  });

  it('hides from the model the tools only the panels use, and no others', async () => {
    const { tools } = await client.listTools();
    const ocultas = tools.filter((t) => {
      const ui = t._meta?.ui as { visibility?: string[] } | undefined;
      return ui?.visibility && !ui.visibility.includes('model');
    });
    expect(ocultas.map((t) => t.name).sort()).toEqual(['version_canon', 'version_dashboard', 'version_manifiesto']);
    for (const t of ocultas) {
      // The panels must still be able to call them, on both hosts.
      expect(t._meta).toMatchObject({
        ui: { visibility: ['app'] },
        'openai/visibility': 'private',
        'openai/widgetAccessible': true,
      });
    }
    for (const t of tools) expect(t.annotations?.destructiveHint).toBe(false);
  });

  it('never exposes an internal evaluation in tools, prompt or instructions', async () => {
    const { tools } = await client.listTools();
    const p = await client.getPrompt({ name: 'crear_manifiesto' });
    const visible = JSON.stringify([tools, p, client.getInstructions()]);
    expect(visible).not.toMatch(/r[uú]brica|sofistic|puntaje|calificaci[oó]n/i);
  });
});

describe('mostrar_dashboard derives Clase/Tema from the breakdowns the model forwards', () => {
  async function dashboard(posiciones: Array<Record<string, unknown>>) {
    const server = buildServer();
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    const result = await client.callTool({ name: 'mostrar_dashboard', arguments: { posiciones } });
    await client.close();
    return (result.structuredContent as {
      posiciones: Array<{ claseDetalle: string | null; temaDetalle: string | null }>;
    }).posiciones;
  }

  it('formats asset_class into claseDetalle and underlying into temaDetalle', async () => {
    const pos = await dashboard([
      {
        n: 'Sabbi Oportunidad',
        c: 'Fondos alternativos',
        a: 180,
        g: 'Global',
        liq: 'Baja',
        asset_class: [
          { name: 'Club Deals', percentage: 19.8 },
          { name: 'Mercados Privados', percentage: 80.2 },
        ],
        underlying: [
          { name: 'Private Credit Senior', percentage: 32.4 },
          { name: 'Private Equity', percentage: 19.9 },
        ],
      },
    ]);
    // formatBreakdown sorts by percentage desc.
    expect(pos[0].claseDetalle).toBe('Mercados Privados 80.2%, Club Deals 19.8%');
    expect(pos[0].temaDetalle).toBe('Private Credit Senior 32.4%, Private Equity 19.9%');
  });

  it('leaves claseDetalle/temaDetalle null when the model forwards no breakdowns', async () => {
    const pos = await dashboard([
      { n: 'Activo fuera del catálogo', c: 'Renta variable', a: 100, g: 'EEUU', liq: 'Media' },
    ]);
    expect(pos[0].claseDetalle).toBeNull();
    expect(pos[0].temaDetalle).toBeNull();
  });

  it('keeps only the underlying breakdown, which the Excel button sends back to split mixed products', async () => {
    const pos = await dashboard([
      {
        n: 'NVIDIA',
        c: 'Renta variable',
        a: 600,
        g: 'EEUU',
        liq: 'Baja',
        asset_class: [{ name: 'Renta Variable', percentage: 100 }],
        underlying: [{ name: 'US Large Cap', percentage: 100 }],
      },
    ]);
    expect(pos[0].claseDetalle).toBe('Renta Variable 100%');
    expect(pos[0] as Record<string, unknown>).not.toHaveProperty('asset_class');
    expect((pos[0] as Record<string, unknown>).underlying).toEqual([{ name: 'US Large Cap', percentage: 100 }]);
  });
});

describe('what the log keeps', () => {
  it('every logged tool has a topic in the admin', async () => {
    const server = buildServer({});
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), c.connect(ct)]);
    const { tools } = await c.listTools();
    await c.close();
    const sinRegistro = /^version_|^consultar_taxonomia$/; // these never call recordToolCall
    const sinTema = tools.map((t) => t.name).filter((n) => !sinRegistro.test(n) && temaDeHerramienta(n) === 'otros');
    expect(sinTema).toEqual([]);
  });

  it('a canon question keeps the fichas returned, or that the search failed', () => {
    const ficha = {
      content: 'x'.repeat(900), estado: 'CONSENSO', conflicto_flag: false, score: 0.8,
      dominio: null, contraargumento: null, contradice: null, aplicabilidad_peru: null,
    };
    expect(resumenCanon({ consulta: 'q', mensaje: '', candidatos: [ficha] })).toEqual({
      fichas: [{ estado: 'CONSENSO', score: 0.8, texto: 'x'.repeat(300) + '…' }],
    });
    expect(resumenCanon({ consulta: 'q', mensaje: '', candidatos: [], motivo: 'asesoria' })).toEqual({ fichas: [], motivo: 'asesoria' });
    // An empty chunk must not turn a good answer into an error.
    const vacia = { ...ficha, content: null as unknown as string };
    expect(resumenCanon({ consulta: 'q', mensaje: '', candidatos: [vacia] }).fichas[0].texto).toBe('');
  });
});

describe('canon tools save their result', () => {
  it.each(['consultar_canon', 'mostrar_canon'])('%s', async (name) => {
    const guardados: unknown[] = [];
    const persistence = {
      upsertUser: async () => ({ id: 'u1' }),
      logInteraction: async () => '5',
      saveInteractionResult: async (id: string, r: unknown) => { guardados.push([id, r]); },
    } as unknown as PersistenceDeps;
    let falla = false;
    const server = buildServer({
      persistence,
      consultarCanon: async () => {
        if (falla) throw new Error('boom');
        return { consulta: 'q', mensaje: '', candidatos: [] };
      },
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const enviar = ct.send.bind(ct);
    ct.send = (m, o) => enviar(m, { ...o, authInfo: { token: 't', clientId: 'sub', scopes: [] } });
    const c = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(st), c.connect(ct)]);
    await c.callTool({ name, arguments: { consulta: 'q' } });
    falla = true;
    expect((await c.callTool({ name, arguments: { consulta: 'q' } })).isError).toBe(true);
    expect(guardados).toEqual([['5', { fichas: [] }], ['5', { error: true }]]);
    await c.close();
  });
});
