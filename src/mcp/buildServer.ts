import { createHash } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { TAXONOMY } from '../domain/taxonomy.js';
import { buildPortfolioView } from '../domain/portfolio.js';
import { buildMcpAppHtml, loadPanelHtml } from '../ui/panel.js';
import { generarExcelBase64 } from '../excel/generate.js';
import { buscarProducto, type BuscarOpts, type CatalogSearchResult } from '../db/catalogSearch.js';
import { poolExecutor } from '../db/pool.js';
import { getSeriesReturnByName, type SeriesReturn } from '../db/seriesReturns.js';
import { getLeafByName } from '../db/classifyProduct.js';
import { consultarCanon, type CanonOpts, type CanonSearchResult } from '../db/canonSearch.js';
import { canonExecutor } from '../db/canonPool.js';
import { embed } from '../embeddings/openai.js';
import { groguExecutor } from '../db/groguPool.js';
import { upsertUser } from '../db/users.js';
import { logInteraction } from '../db/interactions.js';
import { savePortfolio, getPortfolio } from '../db/portfolios.js';
import { recordToolCall, mapPositionsToItems, type PersistenceDeps } from './userContext.js';

/**
 * URI of the MCP App resource that renders the portfolio panel.
 *
 * Content-addressed: the URI embeds a short hash of the panel HTML, so any edit
 * to the panel changes the URI. MCP hosts cache the UI resource by URI, so a
 * stable URI makes an already-open conversation keep showing the OLD panel even
 * after the server restarts. Hashing the content means that after we edit the
 * panel and restart, the connector reconnects, re-reads the tool (new URI), and
 * the host fetches the fresh panel in the SAME chat — no new conversation needed.
 */
function computeDashboardUri(): string {
  try {
    const hash = createHash('sha1').update(loadPanelHtml()).digest('hex').slice(0, 10);
    return `ui://grogu/dashboard-${hash}`;
  } catch {
    // If the panel file can't be read at import time, fall back to a static URI.
    return 'ui://grogu/dashboard';
  }
}
export const DASHBOARD_UI = computeDashboardUri();

/** MIME type of the generated .xlsx workbook. */
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const posicionSchema = z.object({
  id: z.string().optional(),
  n: z.string().min(1).describe('Nombre del instrumento'),
  c: z.string().min(1).describe('Clase de activo'),
  a: z.number().positive().describe('Monto en USD millones'),
  g: z.string().min(1).describe('Geografía'),
  liq: z.enum(['Alta', 'Media', 'Baja']).describe('Liquidez / horizonte'),
  mk: z.string().nullish().describe('Mercado (solo Renta variable)'),
  t: z.string().nullish().describe('Tema'),
  ret: z.tuple([z.number(), z.number()]).nullish().describe('Rango de retorno anual [min, max]'),
  ter: z.number().optional().describe('Comisión de gestión (fracción)'),
  cus: z.number().optional().describe('Custodia anual (fracción)'),
  cust: z.string().optional().describe('Custodio'),
  min: z.number().nullish().describe('Monto mínimo (USD)'),
  lock: z.number().optional().describe('Lock-up en meses'),
  cod: z.string().optional().describe('Código en base'),
  d: z.string().optional().describe('Descripción'),
  sub: z
    .string()
    .nullish()
    .describe('Subcategoría de la taxonomía Sabbi (id de leaf, p. ej. "pub-rv-us-large")'),
});

/**
 * Create a fully wired MCP server instance (tool + panel UI resource).
 * Pure factory with no I/O side effects, so it can be tested against an
 * in-memory transport without starting the HTTP server.
 */
export interface ServerDeps {
  buscarProducto?: (opts: BuscarOpts) => Promise<CatalogSearchResult>;
  consultarCanon?: (opts: CanonOpts) => Promise<CanonSearchResult>;
  persistence?: PersistenceDeps;
  getSeriesReturn?: (name: string) => Promise<SeriesReturn | null>;
  getLeaf?: (name: string) => Promise<string | null>;
}

export function buildServer(deps: ServerDeps = {}): McpServer {
  // Lazy wiring: importing poolExecutor never connects; getPool throws only when called.
  const buscar = deps.buscarProducto ?? ((opts: BuscarOpts) => buscarProducto(poolExecutor, opts));
  const canon = deps.consultarCanon ?? ((opts: CanonOpts) => consultarCanon(canonExecutor, (t) => embed(t), opts));
  const getSeriesReturn =
    deps.getSeriesReturn ?? ((name: string) => getSeriesReturnByName(poolExecutor, name));
  const getLeaf = deps.getLeaf ?? ((name: string) => getLeafByName(poolExecutor, name));
  const persistence: PersistenceDeps = deps.persistence ?? {
    upsertUser: (i) => upsertUser(groguExecutor, i),
    logInteraction: (i) => logInteraction(groguExecutor, i),
    savePortfolio: (uid, items) => savePortfolio(groguExecutor, uid, items),
    getPortfolio: (uid) => getPortfolio(groguExecutor, uid),
  };
  const server = new McpServer({ name: 'grogu-mcp', version: '0.1.0' });

  registerAppTool(
    server,
    'mostrar_dashboard',
    {
      title: 'Mostrar dashboard de portafolio',
      description:
        'Muestra el panel visual del portafolio (vistas global, temas, activos, custodios y comisiones). ' +
        'Úsala cuando el portafolio ya esté armado y clasificado, enviando todas las posiciones con sus campos.',
      inputSchema: {
        posiciones: z.array(posicionSchema).min(1).describe('Posiciones del portafolio'),
        titulo: z.string().optional().describe('Título del portafolio'),
      },
      _meta: { ui: { resourceUri: DASHBOARD_UI } },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mostrar_dashboard', input);
      // Best-effort: override ret with the authoritative series return, matched by name.
      await Promise.all(
        input.posiciones.map(async (p) => {
          try {
            const sr = await getSeriesReturn(p.n);
            if (sr && Number.isFinite(sr.return_min) && Number.isFinite(sr.return_max)) {
              p.ret = [sr.return_min, sr.return_max];
            }
          } catch {
            /* best-effort: keep whatever Claude sent */
          }
          try {
            if (p.sub == null || p.sub === '') {
              const leaf = await getLeaf(p.n);
              if (leaf) p.sub = leaf;
            }
          } catch {
            /* best-effort: leave unclassified */
          }
        }),
      );
      const view = buildPortfolioView(input);
      if (user) {
        try {
          await persistence.savePortfolio(user.id, mapPositionsToItems(input.posiciones));
        } catch (e) {
          console.error('savePortfolio error (ignored):', e instanceof Error ? e.message : e);
        }
      }
      const cp = view.clasePrincipal;
      const text =
        `Panel de "${view.titulo}": ${view.cantidad} posiciones, total USD ${view.total} M. ` +
        `Clase principal: ${cp.clase} (${cp.porcentaje}%).`;
      return {
        content: [{ type: 'text' as const, text }],
        structuredContent: { titulo: view.titulo, posiciones: view.posiciones },
      };
    },
  );

  server.registerTool(
    'descargar_excel',
    {
      title: 'Descargar Excel del portafolio',
      description:
        'Genera un archivo Excel idéntico a la plantilla oficial de Sabbi con la columna Actual% llena desde las posiciones. ' +
        'Requiere que cada posición tenga su "sub" (subcategoría de la taxonomía). Devuelve el .xlsx en base64 para descargar. ' +
        'Las posiciones que no están en el catálogo (clasificadas desde la web) también deben llevar un "sub" válido de la taxonomía Sabbi (usá consultar_taxonomia).',
      inputSchema: {
        posiciones: z.array(posicionSchema).min(1),
        titulo: z.string().optional(),
      },
    },
    async (input, extra) => {
      await recordToolCall(persistence, extra, 'descargar_excel', input);
      try {
        const base64 = await generarExcelBase64(input.posiciones);
        const filename = 'portafolio-sabbi.xlsx';
        return {
          content: [
            { type: 'text' as const, text: `Excel generado (${input.posiciones.length} posiciones): ${filename}` },
            { type: 'resource' as const, resource: { uri: `file:///${filename}`, mimeType: XLSX_MIME, blob: base64 } },
          ],
          structuredContent: { filename, mimeType: XLSX_MIME, base64 },
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo generar el Excel: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'consultar_taxonomia',
    {
      title: 'Consultar la taxonomía Sabbi',
      description:
        'Devuelve las hojas válidas de la taxonomía Sabbi y sus ids, que se usan como "sub" de cada posición. ' +
        'Úsala sobre todo al clasificar un producto encontrado en la web que no está en el catálogo.',
      inputSchema: {},
    },
    async () => {
      const text = TAXONOMY.map((l) => `${l.id} — ${l.categoria} / ${l.rubro} / ${l.sub}`).join('\n');
      return {
        content: [{ type: 'text' as const, text }],
        structuredContent: {
          leaves: TAXONOMY.map((l) => ({ id: l.id, categoria: l.categoria, rubro: l.rubro, sub: l.sub })),
        },
      };
    },
  );

  server.registerTool(
    'buscar_producto',
    {
      title: 'Buscar producto en el catálogo',
      description:
        'Recupera los productos más parecidos del catálogo ya investigado (catalog_product). ' +
        'La similitud de texto (trigramas) es solo un RETRIEVER léxico: devuelve los candidatos más cercanos con un "score" que es una pista, NO un veredicto. ' +
        'Si hay una coincidencia con similitud ≥ 0.95 (o ticker/ISIN exacto), encontrado=true y podés usar ese producto directamente. ' +
        'Si encontrado=false, NO saltes a la web de inmediato: revisá "candidatos" y, como juez semántico, decidí si alguno es plausiblemente el mismo producto (un score bajo no significa que no lo sea) y usá su clasificación. ' +
        'Solo si ningún candidato encaja, buscá el producto en la web y clasificálo con la taxonomía. ' +
        'Pasá el nombre del producto en "consulta" y, si lo tenés, el "ticker_isin".',
      inputSchema: {
        consulta: z.string().min(1).describe('Nombre del producto a buscar'),
        ticker_isin: z.string().optional().describe('Ticker o ISIN exacto, si se conoce'),
        umbral: z.number().min(0).max(1).optional().describe('Umbral de similitud (0..1), default 0.95'),
        limite: z.number().int().positive().optional().describe('Máximo de candidatos, default 10'),
      },
    },
    async (input, extra) => {
      await recordToolCall(persistence, extra, 'buscar_producto', input);
      try {
        const r = await buscar(input);
        return { content: [{ type: 'text' as const, text: r.mensaje }], structuredContent: r as unknown as Record<string, unknown> };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo consultar el catálogo: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'consultar_canon',
    {
      title: 'Consultar el canon de inversión',
      description:
        'Búsqueda semántica sobre el canon de inversión (pensamiento curado de Sabbi). ' +
        'Devuelve las posiciones más cercanas a la consulta con su "estado" epistémico (CONSENSO, TESIS_SABBI, ABIERTA, CONSENSO_CONDICIONADO), ' +
        '"conflicto_flag" y "contraargumento" cuando existan. Respetá el estado: una TESIS_SABBI no es consenso. ' +
        'Pasá la pregunta o concepto en "consulta"; opcionalmente filtrá por "estado".',
      inputSchema: {
        consulta: z.string().min(1).describe('Pregunta o concepto a buscar en el canon'),
        limite: z.number().int().positive().default(5).describe('Máximo de fichas, default 5'),
        estado: z.string().optional().describe('Filtrar por estado (p. ej. CONSENSO, TESIS_SABBI, ABIERTA)'),
      },
    },
    async (input, extra) => {
      await recordToolCall(persistence, extra, 'consultar_canon', input);
      try {
        const r = await canon(input);
        return { content: [{ type: 'text' as const, text: r.mensaje }], structuredContent: r as unknown as Record<string, unknown> };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo consultar el canon: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'mi_portafolio',
    {
      title: 'Mi portafolio guardado',
      description:
        'Devuelve el último portafolio que el usuario autenticado mostró en el dashboard. ' +
        'Requiere que el usuario haya iniciado sesión.',
      inputSchema: {},
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mi_portafolio', input ?? {});
      if (!user) {
        return {
          content: [{ type: 'text' as const, text: 'No hay identidad disponible: el usuario no está autenticado.' }],
        };
      }
      try {
        const saved = await persistence.getPortfolio(user.id);
        const items = saved?.items ?? [];
        const text = items.length
          ? `Tu portafolio guardado tiene ${items.length} posiciones.`
          : 'Todavía no tienes un portafolio guardado.';
        return { content: [{ type: 'text' as const, text }], structuredContent: { items } };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo leer tu portafolio: ${msg}` }], isError: true };
      }
    },
  );

  registerAppResource(
    server,
    'Panel de portafolio',
    DASHBOARD_UI,
    { description: 'Panel visual del portafolio de inversión (Design System SABBI).' },
    async () => ({
      contents: [
        {
          uri: DASHBOARD_UI,
          mimeType: RESOURCE_MIME_TYPE,
          text: buildMcpAppHtml(),
          // Chart.js (cdnjs) + the MCP App client (unpkg) load inside the sandbox.
          _meta: { ui: { csp: { resourceDomains: ['https://unpkg.com', 'https://cdnjs.cloudflare.com'] } } },
        },
      ],
    }),
  );

  return server;
}
