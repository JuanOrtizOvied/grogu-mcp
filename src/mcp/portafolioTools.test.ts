import { describe, it, expect, vi } from 'vitest';
import vm from 'node:vm';
import XlsxPopulate from 'xlsx-populate';
import { classifyPositionsToTemplate } from '../domain/lookThrough.js';
import { CROSSWALK } from '../db/classifyProduct.js';
import { leafById } from '../domain/taxonomy.js';
import { EXCEL_ARGS_JS } from '../ui/panel.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer, DASHBOARD_UI } from './buildServer.js';
import type { PersistenceDeps } from './userContext.js';
import type { PortfolioItem } from '../db/portfolios.js';

function deps(over: Partial<PersistenceDeps> = {}): PersistenceDeps {
  return {
    upsertUser: async () => ({ id: 'u1' }),
    logInteraction: async () => null,
    saveInteractionResult: async () => undefined,
    savePortfolio: vi.fn(async () => ({})),
    getPortfolio: async () => null,
    saveManifesto: async () => ({ manifestoId: 'm', version: 1 }),
    getManifesto: async () => null,
    listManifestoVersions: async () => [],
    getManifestoVersion: async () => null,
    restoreManifesto: async () => ({ version: 1 }),
    getConversation: async () => ({ turnos: [], temas: [] }),
    applyTurnPlan: async () => undefined,
    ...over,
  };
}

async function connect(persistence: PersistenceDeps, autenticado = true, getLeaf: (n: string) => Promise<string | null> = async () => null) {
  const server = buildServer({
    persistence,
    getSeriesReturn: async () => null,
    getLeaf,
    classifyPositions: (pos) => classifyPositionsToTemplate(pos, ({ nombre }) => getLeaf(nombre), CROSSWALK),
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  if (autenticado) {
    const send = ct.send.bind(ct);
    ct.send = (m, o) => send(m, { ...o, authInfo: { token: 't', clientId: 'tok_1', scopes: [] } });
  }
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  return client;
}

const texto = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0].text;
const datos = (r: unknown) => (r as { structuredContent: any }).structuredContent;
const MONTOS = [{ n: 'Depto', c: 'Inmuebles', a: 0.2, g: 'Perú', liq: 'Baja' }];
const PESOS = [
  { n: 'Inmuebles', c: 'Inmuebles', peso_pct: 60, g: 'Perú', liq: 'Baja' },
  { n: 'Fondos', c: 'Fondos', peso_pct: 30, g: 'Global', liq: 'Alta' },
];

describe('guardar_portafolio', () => {
  it('saves, opens the same panel and says whether it is partial', async () => {
    const d = deps();
    const c = await connect(d);
    const tool = (await c.listTools()).tools.find((t) => t.name === 'guardar_portafolio');
    expect((tool?._meta as any).ui.resourceUri).toBe(DASHBOARD_UI);
    const r = await c.callTool({ name: 'guardar_portafolio', arguments: { posiciones: PESOS, completo: false } });
    expect(texto(r)).toMatch(/guardado/i);
    expect(texto(r)).toMatch(/parcial/i);
    expect(datos(r).posiciones).toHaveLength(2);
    const [userId, items, completo] = vi.mocked(d.savePortfolio).mock.calls[0];
    expect([userId, completo]).toEqual(['u1', false]);
    expect((items as PortfolioItem[]).map((i) => (i.metadata as any).peso)).toEqual([60, 30]);
  });

  it('shows weights and never mentions USD when no amounts were given', async () => {
    const r = await (await connect(deps())).callTool({ name: 'guardar_portafolio', arguments: { posiciones: PESOS } });
    expect(datos(r).proporciones).toBe(true);
    expect(texto(r)).not.toMatch(/USD/);
  });

  it('reports a failed save instead of hiding it', async () => {
    const d = deps({ savePortfolio: async () => { throw new Error('db down'); } });
    const r = await (await connect(d)).callTool({ name: 'guardar_portafolio', arguments: { posiciones: MONTOS } });
    expect(r.isError).toBe(true);
    expect(texto(r)).toMatch(/no se pudo guardar/i);
  });

  it('tells an anonymous person that nothing was saved', async () => {
    const d = deps();
    const r = await (await connect(d, false)).callTool({ name: 'guardar_portafolio', arguments: { posiciones: MONTOS } });
    expect(r.isError).toBeFalsy();
    expect(texto(r)).toMatch(/no se guardó/i);
    expect(d.savePortfolio).not.toHaveBeenCalled();
  });

  it('explains how to fix weights above 100', async () => {
    const r = await (await connect(deps())).callTool({
      name: 'guardar_portafolio',
      arguments: { posiciones: PESOS.map((p) => ({ ...p, peso_pct: 80 })) },
    });
    expect(r.isError).toBe(true);
    expect(texto(r)).toContain('160');
  });
});

describe('mostrar_dashboard only shows', () => {
  it('previews positions without saving and says how to save them', async () => {
    const d = deps();
    const r = await (await connect(d)).callTool({ name: 'mostrar_dashboard', arguments: { posiciones: MONTOS } });
    expect(d.savePortfolio).not.toHaveBeenCalled();
    expect(texto(r)).toMatch(/sin guardar/i);
    expect(texto(r)).toContain('guardar_portafolio');
  });
});

describe('mi_portafolio', () => {
  it('returns one list with peso_pct, no ambiguous amount and no amounts in descriptions', async () => {
    const metadata = { n: 'Depto', c: 'Inmuebles', g: 'Perú', liq: 'Baja', peso: 60, d: 'Monto invertido USD 125,000.40' };
    const d = deps({ getPortfolio: async () => ({ items: [{ producto: 'Depto', metadata }], completo: false }) });
    const r = await (await connect(d)).callTool({ name: 'mi_portafolio', arguments: {} });
    expect(datos(r)).toEqual({
      completo: false,
      posiciones: [{ n: 'Depto', c: 'Inmuebles', g: 'Perú', liq: 'Baja', d: 'Monto invertido [monto]', peso_pct: 60 }],
    });
  });
});

describe('descargar_excel', () => {
  it('accepts weights', async () => {
    const posiciones = [{ ...PESOS[0], sub: 'pub-rv-us-large' }];
    const r = await (await connect(deps())).callTool({ name: 'descargar_excel', arguments: { posiciones } });
    expect(r.isError).toBeFalsy();
  });
});

describe('when the account cannot be read', () => {
  it('reports a temporary failure, not a missing session', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const c = await connect(deps({ upsertUser: async () => { throw new Error('db down'); } }));
    for (const [name, args] of [
      ['guardar_portafolio', { posiciones: PESOS }],
      ['mi_portafolio', {}],
      ['mostrar_dashboard', {}],
      ['contexto_manifiesto', {}],
      ['registrar_conversacion', { respuesta: 'x' }],
      ['mostrar_manifiesto', {}],
      ['mi_manifiesto', {}],
    ] as const) {
      const r = await c.callTool({ name, arguments: args as Record<string, unknown> });
      expect([name, r.isError]).toEqual([name, true]);
      expect(texto(r)).toMatch(/vuelve a intentarlo/i);
      expect(texto(r)).not.toMatch(/sesión|autenticado/i);
    }
    err.mockRestore();
  });
});

describe('panel to Excel', () => {
  it('downloads a partial portfolio from what the panel received, keeping 60% and 30%', async () => {
    const c = await connect(deps());
    const conSub = PESOS.map((p, i) => ({ ...p, sub: ['re-peru-residencial', 'pub-rv-us-large'][i] }));
    const panel = datos(await c.callTool({ name: 'guardar_portafolio', arguments: { posiciones: conSub, completo: false } }));
    const args = vm.runInNewContext(`${EXCEL_ARGS_JS}; JSON.stringify(sabbiExcelArgs(${JSON.stringify(panel.posiciones)}, true))`);
    const r = await c.callTool({ name: 'descargar_excel', arguments: JSON.parse(args) });
    expect(r.isError).toBeFalsy();
    const libro = await XlsxPopulate.fromDataAsync(Buffer.from(datos(r).base64, 'base64'));
    expect([17, 59].map((fila) => libro.sheet('Sheet1').cell(`D${fila}`).value())).toEqual([0.6, 0.3]);
  });

  const filas = async (r: unknown, ...ds: number[]) => {
    const libro = await XlsxPopulate.fromDataAsync(Buffer.from(datos(r).base64, 'base64'));
    return ds.map((d) => libro.sheet('Sheet1').cell(`D${d}`).value());
  };

  it('classifies products without subcategory and names the ones it could not place', async () => {
    const c = await connect(deps(), true, async (n) => (n === 'Fondos' ? 'pub-rv-us-large' : null));
    const r = await c.callTool({ name: 'descargar_excel', arguments: { posiciones: PESOS } });
    expect(r.isError).toBeFalsy();
    expect(await filas(r, 59)).toEqual([0.3]);
    expect(texto(r)).toMatch(/sin clasificar: Inmuebles/i);
    expect(datos(r).sin_clasificar).toEqual(['Inmuebles']);
  });

  it('says it plainly when nothing could be classified', async () => {
    const r = await (await connect(deps())).callTool({ name: 'descargar_excel', arguments: { posiciones: PESOS } });
    expect(r.isError).toBe(true);
    expect(texto(r)).toMatch(/ningún producto se pudo clasificar/i);
    expect(texto(r)).not.toMatch(/posiciones\[|\.sub/);
  });

  it('splits a mixed product by its underlying, also from the panel', async () => {
    const [slugA, slugB] = Object.keys(CROSSWALK).filter((k, i, all) => all.findIndex((x) => CROSSWALK[x] === CROSSWALK[k]) === i);
    const mixto = [{ ...PESOS[0], peso_pct: 100, underlying: [{ slugs: [slugA], percentage: 70 }, { slugs: [slugB], percentage: 30 }] }];
    const c = await connect(deps());
    const panel = datos(await c.callTool({ name: 'guardar_portafolio', arguments: { posiciones: mixto } }));
    const args = vm.runInNewContext(`${EXCEL_ARGS_JS}; JSON.stringify(sabbiExcelArgs(${JSON.stringify(panel.posiciones)}, true))`);
    const r = await c.callTool({ name: 'descargar_excel', arguments: JSON.parse(args) });
    const [a, b] = await filas(r, leafById(CROSSWALK[slugA])!.dRow, leafById(CROSSWALK[slugB])!.dRow);
    expect([a, b].map((x) => Math.round(Number(x) * 100))).toEqual([70, 30]);
  });
});
