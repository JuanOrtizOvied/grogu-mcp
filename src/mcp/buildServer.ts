import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { TAXONOMY } from '../domain/taxonomy.js';
import { buildPortfolioView, resolverPonderacion } from '../domain/portfolio.js';
import { buildMcpAppHtml, dashboardVersion } from '../ui/panel.js';
import { buildManifiestoAppHtml, manifiestoVersion } from '../ui/manifiesto.js';
import { buildCanonAppHtml, canonVersion } from '../ui/canon.js';
import { generarExcelDesdeAsignacion } from '../excel/generate.js';
import {
  buscarProducto,
  type BuscarOpts,
  type CatalogSearchResult,
  type CatalogProduct,
} from '../db/catalogSearch.js';
import { poolExecutor } from '../db/pool.js';
import { getSeriesReturnByName, type SeriesReturn } from '../db/seriesReturns.js';
import { getLeafByName, CROSSWALK } from '../db/classifyProduct.js';
import { asignacionDesdeClasificacion, classifyPositionsToTemplate, type PositionClassification } from '../domain/lookThrough.js';
import { composeLeafClassifier, makeLlmLeafClassifier } from '../domain/leafClassifier.js';
import { formatBreakdown } from '../domain/breakdown.js';
import { consultarCanon, type CanonOpts, type CanonSearchResult } from '../db/canonSearch.js';
import { canonExecutor } from '../db/canonPool.js';
import { embed } from '../embeddings/openai.js';
import { groguExecutor } from '../db/groguPool.js';
import { upsertUser } from '../db/users.js';
import { logInteraction, saveInteractionResult } from '../db/interactions.js';
import { savePortfolio, getPortfolio } from '../db/portfolios.js';
import {
  saveManifestoVersion,
  getLatestManifesto,
  listManifestoVersions,
  getManifestoVersion,
  restoreManifestoVersion,
  completarSecciones,
  MANIFESTO_SECTION_KEYS,
  type ManifestoSections,
} from '../db/manifestos.js';
import { getConversation, applyTurnPlan } from '../db/manifestoConversation.js';
import {
  registerConversacionTools,
  REGLAS_CONVERSACION,
  INVITACION_A_REFINAR,
  SOLO_LECTURA,
  GUARDA,
} from './conversacionTools.js';
import {
  authSub,
  avisoSinUsuario,
  recordToolCall,
  guardarResultado,
  resumenCanon,
  mapPositionsToItems,
  mergeClasificacion,
  itemsToPosiciones,
  type PersistenceDeps,
} from './userContext.js';
import type { Posicion } from '../domain/portfolio.js';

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
/** Current content version of the panel (short hash); single source in panel.ts. */
export const DASHBOARD_VERSION = dashboardVersion();
export const DASHBOARD_UI = `ui://grogu/dashboard-${DASHBOARD_VERSION}`;

/** Current content version of the manifesto panel (short hash); single source in manifiesto.ts. */
export const MANIFESTO_VERSION = manifiestoVersion();
/** URI of the MCP App resource that renders the manifesto panel (content-addressed, like DASHBOARD_UI). */
export const MANIFESTO_UI = `ui://grogu/manifiesto-${MANIFESTO_VERSION}`;

/** Current content version of the canon exploration panel (short hash); single source in canon.ts. */
export const CANON_VERSION = canonVersion();
/** URI of the MCP App resource that renders the canon exploration panel (content-addressed). */
export const CANON_UI = `ui://grogu/canon-${CANON_VERSION}`;

/** MIME type of the generated .xlsx workbook. */
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const posicionSchema = z.object({
  id: z.string().optional(),
  n: z.string().min(1).describe('Nombre del instrumento'),
  c: z.string().min(1).describe('Clase de activo'),
  peso_pct: z
    .number()
    .positive()
    .max(100)
    .optional()
    .describe('Peso en el portafolio, en % (60 = 60%). Úsalo cuando la persona da porcentajes. En todas las posiciones o en ninguna.'),
  a: z
    .number()
    .positive()
    .optional()
    .describe('Monto en USD millones, solo si la persona lo dio. Nunca se almacena: se guarda su peso. No lo combines con peso_pct.'),
  g: z.string().min(1).describe('Geografía. "Sin dato" si no se sabe.'),
  liq: z.enum(['Alta', 'Media', 'Baja', 'Sin dato']).describe('Liquidez / horizonte. "Sin dato" si no se sabe: no la supongas.'),
  mk: z.string().nullish().describe('Mercado (solo Renta variable)'),
  t: z.string().nullish().describe('Tema'),
  // Array of exactly 2 numbers [min, max]. NOT z.tuple: tuples emit JSON Schema with
  // array-form `items` ([{...},{...}]), which ChatGPT's Apps SDK validator rejects
  // ("Invalid MCP tool schema"). A single-schema array with length 2 is equivalent and valid.
  ret: z.array(z.number()).length(2).nullish().describe('Rango de retorno anual [min, max]'),
  ter: z.number().nullish().describe('Comisión de gestión (fracción). Omítela si no la sabes; 0 solo si está confirmado que no cobra.'),
  cus: z.number().nullish().describe('Custodia anual (fracción). Omítela si no la sabes; 0 solo si está confirmado.'),
  cust: z.string().optional().describe('Custodio'),
  min: z.number().nullish().describe('Monto mínimo (USD)'),
  lock: z.number().nullish().describe('Lock-up en meses. Omítelo si no lo sabes; 0 solo si está confirmado que no tiene.'),
  cod: z.string().optional().describe('Código en base'),
  d: z.string().optional().describe('Descripción'),
  sub: z
    .string()
    .nullish()
    .describe('Subcategoría de la taxonomía Sabbi (id de leaf, p. ej. "pub-rv-us-large")'),
  asset_class: z
    .array(
      z.object({
        name: z.string().optional(),
        slugs: z.array(z.string()).optional(),
        percentage: z.number().optional(),
      }),
    )
    .nullish()
    .describe(
      'Desglose de clase de activo. Copialo TAL CUAL del campo asset_class que devuelve buscar_producto ' +
        '(array de {name, percentage}). Se muestra en la columna Clase del panel.',
    ),
  underlying: z
    .array(
      z.object({
        name: z.string().optional(),
        slugs: z.array(z.string()).optional(),
        percentage: z.number().optional(),
      }),
    )
    .nullish()
    .describe(
      'Desglose de subyacente. Copialo TAL CUAL del campo underlying que devuelve buscar_producto ' +
        '(array de {name, percentage}). Se muestra en la columna Tema del panel.',
    ),
});

/**
 * Server-level guidance sent to clients on initialize. The first 512 characters must
 * stand on their own (ChatGPT may only weigh those), so the essentials come first.
 */
const SERVER_INSTRUCTIONS = `Ayudas a una persona a escribir y refinar su manifiesto de inversión conversando. Llama SIEMPRE primero a contexto_manifiesto (lo ya conversado; no repitas preguntas). Antes de empezar, invítala a compartir su portafolio (opcional, basta con % aproximados) y guárdalo con guardar_portafolio. Haz una sola pregunta por mensaje, adaptada a ella, y guarda cada turno con registrar_conversacion: es una charla, no un cuestionario. No des asesoría financiera, no recomiendes productos ni inventes datos.

Portafolio: clasifica cada posición con buscar_producto y consultar_taxonomia, y guárdalo con guardar_portafolio, que además abre el panel. mostrar_dashboard solo lo muestra. Bastan pesos en % (peso_pct): los montos no hacen falta. Cuando una posición coincida con un producto del catálogo, incluye asset_class y underlying copiados TAL CUAL del resultado. Después de mostrarlo, pregunta si quiere agregar posiciones o pasar a su manifiesto, y espera su respuesta. Usa solo las cifras que dio la persona.

Manifiesto: cuando haya material suficiente, o cuando la persona lo pida, muestra un borrador con mostrar_manifiesto y guárdalo con guardar_manifiesto solo si lo aprueba. Siempre se puede seguir refinando: una sección, una respuesta anterior o un tema nuevo. Cada guardado crea una versión y nada se borra.

Canon: si quiere conocer el pensamiento curado de Sabbi, usa mostrar_canon (o consultar_canon en texto). Respeta el "estado" de cada ficha: CONSENSO es visión compartida; TESIS_SABBI es una tesis propia de Sabbi, NO consenso; ABIERTA es un tema sin cerrar; CASA_PRODUCTO habla de productos de la propia casa y nunca es una recomendación. Señala contraargumentos y di siempre el "aviso" de conflicto de interés. Mientras conversan sobre su manifiesto no lo abras por iniciativa propia: importa lo que piensa la persona.`;

/** Guided prompt for writing or refining the manifesto. Same rules the tools return. */
const CREAR_MANIFIESTO_PROMPT = `Vas a ayudar a la persona a escribir o refinar su manifiesto de inversión ("Mi Filosofía de Inversión"): un texto que lea y diga "esto me representa".

Empieza llamando a contexto_manifiesto: trae lo ya conversado, su portafolio y su manifiesto actual, si existe. Retoma desde ahí.

${REGLAS_CONVERSACION}

En cada turno llama una vez a registrar_conversacion con lo que dijo ("respuesta"), los "temas" que avanzaron y tu "siguiente_pregunta". Luego haz exactamente esa pregunta y espera.

Borrador: escribe las 5 "secciones" en primera persona, en prosa y con sus propias expresiones, entre 400 y 800 palabras en total según el material que haya:
- filosofia: su filosofía en una frase, con el para qué de su capital.
- digo_vs_tengo: el portafolio que describe frente al que tiene, con porcentajes, y la lógica que hay detrás. Sin portafolio guardado, solo lo que describe.
- me_formo: de dónde viene su patrimonio y las experiencias que cambiaron su forma de invertir.
- principios: horizonte, liquidez, límites y cómo decide; solo reglas que sigue de verdad.
- puntos_ciegos: lo que le preocupa, los sesgos que reconoce en sí y las preguntas que siguen abiertas.
Muéstralo con mostrar_manifiesto antes de guardar y pregunta qué no le representa.

Guardar: solo cuando lo apruebe, con guardar_manifiesto. Para refinar, envía únicamente las secciones que cambian; las demás se conservan intactas. Si corrige una respuesta anterior, regístrala con "corrige_respuesta_id" y propone el cambio en las secciones afectadas.

Después de guardar: ${INVITACION_A_REFINAR}

Cada guardado crea una versión: puede verlas con historial_manifiesto y volver a una con restaurar_manifiesto.`;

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
  /** Homologate positions into Excel-template leaves (per product) to persist on save. */
  classifyPositions?: (posiciones: Posicion[]) => Promise<PositionClassification[]>;
}

/** Render one catalog product's classification as a single text line the model can read. */
function serializarProducto(p: CatalogProduct): string {
  const j = (v: unknown): string => (v == null ? 'null' : JSON.stringify(v));
  return [
    `name=${p.name}`,
    `code=${p.code}`,
    p.ticker_isin ? `ticker_isin=${p.ticker_isin}` : null,
    p.manager ? `manager=${p.manager}` : null,
    `asset_class=${j(p.asset_class)}`,
    `geographic_focus=${j(p.geographic_focus)}`,
    `underlying=${j(p.underlying)}`,
    p.currency ? `currency=${p.currency}` : null,
    p.investment_horizon ? `horizon=${p.investment_horizon}` : null,
  ]
    .filter(Boolean)
    .join(' | ');
}

/**
 * Serialize a catalog search into the text `content` block so the MODEL (not just
 * the panel via structuredContent) sees the real classification, not only the
 * confidence message. MCP backwards-compat: a structured result SHOULD also be
 * returned as text.
 */
function serializarCatalogo(r: CatalogSearchResult): string {
  if (r.encontrado && r.producto) {
    return `${r.mensaje}\n\nProducto: ${serializarProducto(r.producto)}`;
  }
  if (r.candidatos.length > 0) {
    const lista = r.candidatos
      .map((c, i) => `[${i + 1}] score=${c.score.toFixed(3)} | ${serializarProducto(c)}`)
      .join('\n');
    return `${r.mensaje}\n\nCandidatos:\n${lista}`;
  }
  return r.mensaje;
}

/** Serialize canon fichas into the text `content` block (status, text, counterargument, conflict). */
function serializarCanon(r: CanonSearchResult): string {
  if (r.candidatos.length === 0) return r.mensaje;
  const fichas = r.candidatos
    .map((c, i) => {
      const cab = [
        `[${i + 1}] estado=${c.estado}`,
        c.conflicto_flag ? 'conflicto=sí' : null,
        c.dominio ? `dominio=${String(c.dominio)}` : null,
      ]
        .filter(Boolean)
        .join(' | ');
      const lineas = [cab, c.content];
      if (c.aviso) lineas.push(`Aviso: ${c.aviso}`);
      if (c.contraargumento) lineas.push(`Contraargumento: ${String(c.contraargumento)}`);
      if (c.contradice) lineas.push(`Contradice: ${String(c.contradice)}`);
      if (c.aplicabilidad_peru) lineas.push(`Aplicabilidad Perú: ${String(c.aplicabilidad_peru)}`);
      return lineas.join('\n');
    })
    .join('\n\n');
  return `${r.mensaje}\n\n${fichas}`;
}

export function buildServer(deps: ServerDeps = {}): McpServer {
  // Lazy wiring: importing poolExecutor never connects; getPool throws only when called.
  const buscar = deps.buscarProducto ?? ((opts: BuscarOpts) => buscarProducto(poolExecutor, opts));
  const canon = deps.consultarCanon ?? ((opts: CanonOpts) => consultarCanon(canonExecutor, (t) => embed(t), opts));
  const getSeriesReturn =
    deps.getSeriesReturn ?? ((name: string) => getSeriesReturnByName(poolExecutor, name));
  const getLeaf = deps.getLeaf ?? ((name: string) => getLeafByName(poolExecutor, name));
  // Default homologation: underlying slug via CROSSWALK, else catalog fuzzy (getLeaf),
  // else the LLM classifier. Computed once at save time and persisted per product.
  const classifyPositions =
    deps.classifyPositions ??
    ((pos: Posicion[]) =>
      classifyPositionsToTemplate(
        pos,
        composeLeafClassifier((n) => getLeaf(n), makeLlmLeafClassifier({})),
        CROSSWALK,
      ));
  const persistence: PersistenceDeps = deps.persistence ?? {
    upsertUser: (i) => upsertUser(groguExecutor, i),
    logInteraction: (i) => logInteraction(groguExecutor, i),
    saveInteractionResult: (id, r) => saveInteractionResult(groguExecutor, id, r),
    savePortfolio: (uid, items, completo) => savePortfolio(groguExecutor, uid, items, completo),
    getPortfolio: (uid) => getPortfolio(groguExecutor, uid),
    saveManifesto: (uid, m) => saveManifestoVersion(groguExecutor, uid, m),
    getManifesto: (uid) => getLatestManifesto(groguExecutor, uid),
    listManifestoVersions: (uid) => listManifestoVersions(groguExecutor, uid),
    getManifestoVersion: (uid, v) => getManifestoVersion(groguExecutor, uid, 'default', v),
    restoreManifesto: (uid, v) => restoreManifestoVersion(groguExecutor, uid, 'default', v),
    getConversation: (uid) => getConversation(groguExecutor, uid),
    applyTurnPlan: (uid, plan) => applyTurnPlan(groguExecutor, uid, plan),
  };
  const server = new McpServer({ name: 'grogu-mcp', version: '0.1.0' }, { instructions: SERVER_INSTRUCTIONS });

  /** Enrich, normalize and package positions for the panel. `posiciones` is mutated on purpose (ret, sub). */
  const armarPanel = async (posiciones: Posicion[], proporciones: boolean, titulo?: string) => {
    await Promise.all(
      posiciones.map(async (p) => {
        // Best-effort: override ret with the authoritative series return, matched by name.
        try {
          const sr = await getSeriesReturn(p.n);
          if (sr && Number.isFinite(sr.return_min) && Number.isFinite(sr.return_max)) {
            p.ret = [sr.return_min, sr.return_max];
          }
        } catch {
          /* best-effort: keep whatever the client sent */
        }
        try {
          if (p.sub == null || p.sub === '') {
            const leaf = await getLeaf(p.n);
            if (leaf) p.sub = leaf;
          }
        } catch {
          /* best-effort: leave unclassified */
        }
        // Clase/Tema columns show boba's asset_class/underlying breakdowns (with %).
        // The model is the semantic matcher: it copies these from buscar_producto into
        // the position. We only format them; null (absent/invalid) → the panel falls
        // back to the single class/theme the model sent.
        p.claseDetalle = formatBreakdown(p.asset_class);
        p.temaDetalle = formatBreakdown(p.underlying);
      }),
    );
    const view = buildPortfolioView({ posiciones, titulo, proporciones });
    // The panel sends its positions back for the Excel: keep the breakdown that splits a mixed product.
    const paraPanel = view.posiciones.map((v, i) =>
      posiciones[i].underlying ? { ...v, underlying: posiciones[i].underlying } : v,
    );
    const cp = view.clasePrincipal;
    // In weights mode `a` is a %, never an amount: no absolute USD figure may be reported.
    const resumen =
      `"${view.titulo}": ${view.cantidad} posiciones` +
      (proporciones ? ', en pesos (%). No menciones montos: no están disponibles. ' : `, total USD ${view.total} M. `) +
      `Clase principal: ${cp.clase} (${cp.porcentaje}%).`;
    return { resumen, structuredContent: { titulo: view.titulo, posiciones: paraPanel, proporciones } };
  };

  // `ui.resourceUri` is the MCP Apps standard (Claude). `openai/outputTemplate`
  // is the ChatGPT Apps SDK compatibility alias — same URI, so one panel renders on both hosts.
  const panelMeta = { ui: { resourceUri: DASHBOARD_UI }, 'openai/outputTemplate': DASHBOARD_UI };

  const SIGUIENTE_PASO =
    'Siguiente paso (no cierres la conversación): pregunta a la persona si quiere agregar más posiciones al portafolio ' +
    'o conversar sobre su manifiesto de inversión ("Mi Filosofía de Inversión", empieza con contexto_manifiesto; si ya existe uno, ahí verás si conviene refinarlo), y espera su respuesta.';

  registerAppTool(
    server,
    'guardar_portafolio',
    {
      annotations: GUARDA,
      title: 'Guardar portafolio',
      description:
        'Guarda el portafolio de la persona y abre su panel visual. Úsala cuando comparta sus posiciones o cuando cambien. ' +
        'Envía SIEMPRE todas las posiciones vigentes, no solo las nuevas: reemplazan a las actuales, y las anteriores quedan en el historial. ' +
        'Bastan los bloques principales con peso_pct aproximado; los montos no se almacenan. Requiere sesión iniciada.',
      inputSchema: {
        posiciones: z.array(posicionSchema).min(1).describe('Todas las posiciones del portafolio'),
        completo: z
          .boolean()
          .optional()
          .describe('true si la persona dijo que es todo su portafolio; false si es solo una parte. Omítelo si no lo dijo.'),
        titulo: z.string().optional().describe('Título del portafolio'),
      },
      _meta: panelMeta,
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'guardar_portafolio', input);
      try {
        const { posiciones, proporciones } = resolverPonderacion(input.posiciones);
        const { resumen, structuredContent } = await armarPanel(posiciones, proporciones, input.titulo);
        if (!user && authSub(extra)) return avisoSinUsuario(extra);
        if (!user) {
          return {
            content: [{ type: 'text' as const, text: `${resumen} No se guardó: no hay sesión iniciada. ${SIGUIENTE_PASO}` }],
            structuredContent,
          };
        }
        let items = mapPositionsToItems(posiciones, { proporciones });
        // Persist the Excel-template homologation (categoría/subcategoría) per product.
        try {
          items = mergeClasificacion(items, await classifyPositions(posiciones));
        } catch (e) {
          console.error('classifyPositions error (ignored):', e instanceof Error ? e.message : e);
        }
        const completo = input.completo ?? null;
        await persistence.savePortfolio(user.id, items, completo);
        const alcance = completo === null ? '' : completo ? ' (completo)' : ' (parcial)';
        return {
          content: [{ type: 'text' as const, text: `Portafolio guardado${alcance}. ${resumen} ${SIGUIENTE_PASO}` }],
          structuredContent,
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo guardar el portafolio: ${msg}` }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    'mostrar_dashboard',
    {
      annotations: SOLO_LECTURA,
      title: 'Mostrar dashboard de portafolio',
      description:
        'Abre el panel visual del portafolio guardado (p. ej. "muéstrame mi portafolio"): vistas global, temas, activos, ' +
        'custodios y comisiones. Solo muestra, no guarda. Si envías posiciones, las muestra como vista previa sin guardar; ' +
        'para guardarlas usa guardar_portafolio.',
      inputSchema: {
        posiciones: z
          .array(posicionSchema)
          .optional()
          .describe('Solo para una vista previa sin guardar. Si se omite, se usa el portafolio guardado.'),
        titulo: z.string().optional().describe('Título del portafolio'),
      },
      _meta: panelMeta,
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mostrar_dashboard', input);
      try {
        const esBorrador = (input.posiciones ?? []).length > 0;
        if (esBorrador) {
          const { posiciones, proporciones } = resolverPonderacion(input.posiciones!);
          const { resumen, structuredContent } = await armarPanel(posiciones, proporciones, input.titulo);
          return {
            content: [
              {
                type: 'text' as const,
                text: `Vista previa sin guardar. ${resumen} Si la persona quiere conservarlo, usa guardar_portafolio con estas posiciones.`,
              },
            ],
            structuredContent,
          };
        }
        if (!user && authSub(extra)) return avisoSinUsuario(extra);
        const guardado = user ? await persistence.getPortfolio(user.id) : null;
        const posiciones = itemsToPosiciones(guardado?.items ?? []);
        if (posiciones.length === 0) {
          const text = user
            ? 'Todavía no hay un portafolio guardado. Pide las posiciones, o los bloques principales con su %, y usa guardar_portafolio.'
            : 'No se enviaron posiciones y no hay sesión iniciada. Inicia sesión para ver tu portafolio guardado, o envía las posiciones.';
          return { content: [{ type: 'text' as const, text }] };
        }
        const { resumen, structuredContent } = await armarPanel(posiciones, true, input.titulo);
        return {
          content: [{ type: 'text' as const, text: `Portafolio guardado: ${resumen} ${SIGUIENTE_PASO}` }],
          structuredContent,
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo mostrar el portafolio: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'version_dashboard',
    {
      annotations: SOLO_LECTURA,
      title: 'Versión del dashboard',
      description:
        'Devuelve la versión actual (hash de contenido) del panel desplegado. La usa el propio panel ' +
        'para avisar, con un banner, si hay una versión más reciente que la que se está viendo.',
      inputSchema: {},
    },
    async () => ({
      content: [{ type: 'text' as const, text: `Versión del dashboard: ${DASHBOARD_VERSION}.` }],
      structuredContent: { version: DASHBOARD_VERSION },
    }),
  );

  server.registerTool(
    'version_manifiesto',
    {
      annotations: SOLO_LECTURA,
      title: 'Versión del manifiesto',
      description:
        'Devuelve la versión actual (hash de contenido) del panel del manifiesto desplegado. La usa el ' +
        'propio panel para avisar, con un banner, si hay una versión más reciente que la que se está viendo.',
      inputSchema: {},
    },
    async () => ({
      content: [{ type: 'text' as const, text: `Versión del manifiesto: ${MANIFESTO_VERSION}.` }],
      structuredContent: { version: MANIFESTO_VERSION },
    }),
  );

  server.registerTool(
    'descargar_excel',
    {
      annotations: SOLO_LECTURA,
      title: 'Descargar Excel del portafolio',
      description:
        'Genera un archivo Excel idéntico a la plantilla oficial de Sabbi con la columna Actual% llena desde las posiciones. ' +
        'Clasifica cada producto por su subyacente, su "sub" (consultar_taxonomia) o su nombre, y avisa cuáles no pudo clasificar. ' +
        'Devuelve el .xlsx en base64 para descargar.',
      inputSchema: {
        posiciones: z.array(posicionSchema).min(1),
        titulo: z.string().optional(),
      },
    },
    async (input, extra) => {
      await recordToolCall(persistence, extra, 'descargar_excel', input);
      try {
        const { posiciones, proporciones } = resolverPonderacion(input.posiciones);
        // Same homologation as the admin download: underlying, then subcategory, then name.
        const { rows, unresolved } = asignacionDesdeClasificacion(await classifyPositions(posiciones), { proporciones });
        if (rows.length === 0) {
          const text = `Ningún producto se pudo clasificar en la plantilla Sabbi (${unresolved.join(', ')}). Pide más detalle de cada uno o indica su "sub" con consultar_taxonomia.`;
          return { content: [{ type: 'text' as const, text }], isError: true };
        }
        const base64 = (await generarExcelDesdeAsignacion(rows)).toString('base64');
        const filename = 'portafolio-sabbi.xlsx';
        return {
          content: [
            { type: 'text' as const, text: `Excel generado (${input.posiciones.length} posiciones): ${filename}.${unresolved.length ? ` Sin clasificar: ${unresolved.join(', ')}; su peso no aparece en ninguna fila.` : ''}` },
            { type: 'resource' as const, resource: { uri: `file:///${filename}`, mimeType: XLSX_MIME, blob: base64 } },
          ],
          structuredContent: { filename, mimeType: XLSX_MIME, base64, sin_clasificar: unresolved },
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
      annotations: SOLO_LECTURA,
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
      annotations: SOLO_LECTURA,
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
        return { content: [{ type: 'text' as const, text: serializarCatalogo(r) }], structuredContent: r as unknown as Record<string, unknown> };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo consultar el catálogo: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'consultar_canon',
    {
      annotations: SOLO_LECTURA,
      title: 'Consultar el canon de inversión',
      description:
        'Búsqueda semántica sobre el canon de inversión (pensamiento curado de Sabbi). ' +
        'Devuelve las posiciones más cercanas a la consulta con su "estado" epistémico (CONSENSO, TESIS_SABBI, ABIERTA, CONSENSO_CONDICIONADO, CASA_PRODUCTO), ' +
        '"aviso" de conflicto de interés y "contraargumento" cuando existan. Di siempre el aviso. Respeta el estado: una TESIS_SABBI no es consenso. ' +
        'Pasa la pregunta o concepto en "consulta"; opcionalmente filtra por "estado".',
      inputSchema: {
        consulta: z.string().min(1).describe('Pregunta o concepto a buscar en el canon'),
        limite: z.number().int().positive().default(5).describe('Máximo de fichas, default 5'),
        estado: z.string().optional().describe('Filtrar por estado (p. ej. CONSENSO, TESIS_SABBI, ABIERTA, CASA_PRODUCTO)'),
      },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'consultar_canon', input);
      try {
        const r = await canon(input);
        await guardarResultado(persistence, user, resumenCanon(r));
        return { content: [{ type: 'text' as const, text: serializarCanon(r) }], structuredContent: r as unknown as Record<string, unknown> };
      } catch (e) {
        await guardarResultado(persistence, user, { error: true });
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo consultar el canon: ${msg}` }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    'mostrar_canon',
    {
      annotations: SOLO_LECTURA,
      title: 'Explorar el canon de inversión',
      description:
        'Abre el PANEL visual del canon de inversión (pensamiento curado de Sabbi) para que la persona lo explore. ' +
        'Hace la misma búsqueda semántica que consultar_canon pero además renderiza las fichas con su ESTADO ' +
        'epistémico visible (CONSENSO, TESIS_SABBI, CONSENSO_CONDICIONADO, ABIERTA, CASA_PRODUCTO), contraargumentos y avisos de conflicto de interés. ' +
        'Úsala cuando la persona quiera conocer, indagar o investigar el canon. Respeta el estado: una TESIS_SABBI no es consenso.',
      inputSchema: {
        consulta: z.string().min(1).describe('Pregunta o concepto a explorar en el canon'),
        limite: z.number().int().positive().default(5).describe('Máximo de fichas, default 5'),
        estado: z.string().optional().describe('Filtrar por estado (p. ej. CONSENSO, TESIS_SABBI, ABIERTA, CASA_PRODUCTO)'),
      },
      _meta: { ui: { resourceUri: CANON_UI }, 'openai/outputTemplate': CANON_UI },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mostrar_canon', input);
      try {
        const r = await canon(input);
        await guardarResultado(persistence, user, resumenCanon(r));
        const text =
          `Canon: ${r.candidatos.length} ficha(s) para "${r.consulta}". ` +
          `Respeta el "estado" de cada ficha (una TESIS_SABBI no es consenso), señala contraargumentos y di siempre el "aviso" de conflicto de interés.`;
        return { content: [{ type: 'text' as const, text }], structuredContent: r as unknown as Record<string, unknown> };
      } catch (e) {
        await guardarResultado(persistence, user, { error: true });
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo abrir el canon: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'version_canon',
    {
      annotations: SOLO_LECTURA,
      title: 'Versión del canon',
      description:
        'Devuelve la versión actual (hash de contenido) del panel del canon desplegado. La usa el propio panel ' +
        'para avisar, con un banner, si hay una versión más reciente que la que se está viendo.',
      inputSchema: {},
    },
    async () => ({
      content: [{ type: 'text' as const, text: `Versión del canon: ${CANON_VERSION}.` }],
      structuredContent: { version: CANON_VERSION },
    }),
  );

  server.registerTool(
    'mi_portafolio',
    {
      annotations: SOLO_LECTURA,
      title: 'Mi portafolio guardado',
      description:
        'Devuelve las posiciones del portafolio guardado, con su peso en % (peso_pct), y si la persona dijo que está completo. ' +
        'No incluye montos: no se almacenan. Requiere sesión iniciada.',
      inputSchema: {},
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mi_portafolio', input ?? {});
      if (!user) return avisoSinUsuario(extra);
      try {
        const saved = await persistence.getPortfolio(user.id);
        const posiciones = itemsToPosiciones(saved?.items ?? []).map(
          ({ a, clasificacionTemplate: _c, sinClasificar: _s, ...p }) => ({ ...p, peso_pct: a }),
        );
        const text = posiciones.length
          ? `Tu portafolio guardado tiene ${posiciones.length} posiciones. Puedes abrirlo con mostrar_dashboard (sin argumentos).`
          : 'Todavía no tienes un portafolio guardado.';
        return {
          content: [{ type: 'text' as const, text }],
          structuredContent: { completo: saved?.completo ?? null, posiciones },
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo leer tu portafolio: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'guardar_manifiesto',
    {
      annotations: GUARDA,
      title: 'Guardar manifiesto de inversión',
      description:
        'Guarda el manifiesto de inversión del usuario autenticado ("Mi Filosofía de Inversión") después de que la persona lo aprobó. ' +
        'La primera vez necesita las 5 secciones. Para refinar, envía SOLO las que cambian: las demás se conservan intactas. ' +
        'Cada guardado crea una versión nueva y no borra nada. Requiere sesión iniciada.',
      inputSchema: {
        secciones: z
          .object({
            filosofia: z.string().describe('Sección 1: mi filosofía en una frase'),
            digo_vs_tengo: z.string().describe('Sección 2: lo que digo y lo que tengo (descrito vs. real)'),
            me_formo: z.string().describe('Sección 3: lo que me formó'),
            principios: z.string().describe('Sección 4: mis principios y reglas'),
            puntos_ciegos: z.string().describe('Sección 5: puntos ciegos y preguntas abiertas'),
          })
          .partial()
          .describe('Secciones nuevas o modificadas (prosa, primera persona)'),
        titulo: z.string().optional().describe('Título; por defecto "Mi Filosofía de Inversión"'),
      },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'guardar_manifiesto', input);
      if (!user) return avisoSinUsuario(extra);
      try {
        const previo = await persistence.getManifesto(user.id);
        const r = await persistence.saveManifesto(user.id, {
          titulo: input.titulo ?? previo?.titulo,
          secciones: completarSecciones(input.secciones, previo),
        });
        return {
          content: [
            { type: 'text' as const, text: `Manifiesto guardado (versión ${r.version}). ${INVITACION_A_REFINAR}` },
          ],
          structuredContent: { manifestoId: r.manifestoId, version: r.version },
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo guardar tu manifiesto: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'mi_manifiesto',
    {
      annotations: SOLO_LECTURA,
      title: 'Mi manifiesto guardado',
      description:
        'Devuelve la última versión del manifiesto de inversión del usuario autenticado, con sus 5 secciones. ' +
        'Requiere que el usuario haya iniciado sesión.',
      inputSchema: {},
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mi_manifiesto', input ?? {});
      if (!user) return avisoSinUsuario(extra);
      try {
        const m = await persistence.getManifesto(user.id);
        const text = m
          ? `Tu manifiesto "${m.titulo}" (versión ${m.version}).`
          : 'Todavía no tienes un manifiesto guardado.';
        return { content: [{ type: 'text' as const, text }], structuredContent: { manifiesto: m } };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo leer tu manifiesto: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'historial_manifiesto',
    {
      annotations: SOLO_LECTURA,
      title: 'Historial de versiones del manifiesto',
      description:
        'Lista las versiones guardadas del manifiesto del usuario autenticado (más reciente primero). ' +
        'Requiere que el usuario haya iniciado sesión.',
      inputSchema: {},
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'historial_manifiesto', input ?? {});
      if (!user) return avisoSinUsuario(extra);
      try {
        const versiones = await persistence.listManifestoVersions(user.id);
        const text = versiones.length
          ? `Tu manifiesto tiene ${versiones.length} versión(es). La más reciente es la ${versiones[0].version}.`
          : 'Todavía no tienes versiones guardadas de tu manifiesto.';
        return { content: [{ type: 'text' as const, text }], structuredContent: { versiones } };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo leer el historial: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'restaurar_manifiesto',
    {
      annotations: GUARDA,
      title: 'Restaurar una versión del manifiesto',
      description:
        'Restaura una versión anterior creando una versión nueva con ese contenido (no borra el historial). ' +
        'Requiere que el usuario haya iniciado sesión.',
      inputSchema: {
        version: z.number().int().positive().describe('Número de versión a restaurar'),
      },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'restaurar_manifiesto', input);
      if (!user) return avisoSinUsuario(extra);
      try {
        const r = await persistence.restoreManifesto(user.id, input.version);
        return {
          content: [
            { type: 'text' as const, text: `Restauré la versión ${input.version} como nueva versión ${r.version}.` },
          ],
          structuredContent: { version: r.version, restoredFrom: input.version },
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo restaurar: ${msg}` }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    'mostrar_manifiesto',
    {
      annotations: SOLO_LECTURA,
      title: 'Mostrar manifiesto de inversión',
      description:
        'Abre el panel visual del manifiesto ("Mi Filosofía de Inversión") con sus 5 secciones y el historial de versiones. ' +
        'Sin argumentos muestra el manifiesto GUARDADO (requiere sesión iniciada). Pasa "secciones" (todas o solo las que cambian) para ' +
        'previsualizar un BORRADOR en el panel ANTES de guardarlo.',
      inputSchema: {
        secciones: z
          .object({
            filosofia: z.string(),
            digo_vs_tengo: z.string(),
            me_formo: z.string(),
            principios: z.string(),
            puntos_ciegos: z.string(),
          })
          .partial()
          .optional()
          .describe('Secciones del borrador (parciales). Si se pasan, el panel muestra el borrador sin guardarlo.'),
        titulo: z.string().optional().describe('Título del borrador'),
      },
      _meta: { ui: { resourceUri: MANIFESTO_UI }, 'openai/outputTemplate': MANIFESTO_UI },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mostrar_manifiesto', input ?? {});
      const draft = input?.secciones;
      // Draft preview: render the sections passed in, without reading or writing the saved manifesto.
      if (draft) {
        let versiones: Awaited<ReturnType<typeof persistence.listManifestoVersions>> = [];
        let guardado: Awaited<ReturnType<typeof persistence.getManifesto>> = null;
        if (user) {
          try {
            [versiones, guardado] = await Promise.all([
              persistence.listManifestoVersions(user.id),
              persistence.getManifesto(user.id),
            ]);
          } catch (e) {
            console.error('draft context error (ignored):', e instanceof Error ? e.message : e);
          }
        }
        // A one-section refinement is previewed over the saved text, not over blanks.
        const secciones = MANIFESTO_SECTION_KEYS.reduce((acc, k) => {
          acc[k] = draft[k] ?? guardado?.secciones[k] ?? '';
          return acc;
        }, {} as ManifestoSections);
        const manifiesto = {
          titulo: (input.titulo ?? '').trim() || guardado?.titulo || 'Mi Filosofía de Inversión',
          secciones,
          version: (versiones[0]?.version ?? 0) + 1,
          createdAt: new Date().toISOString(),
        };
        return {
          content: [{ type: 'text' as const, text: `Borrador del manifiesto "${manifiesto.titulo}" (sin guardar). Pregunta qué no le representa y guárdalo solo si lo aprueba.` }],
          structuredContent: { manifiesto, versiones },
        };
      }
      if (!user) return avisoSinUsuario(extra);
      try {
        const [manifiesto, versiones] = await Promise.all([
          persistence.getManifesto(user.id),
          persistence.listManifestoVersions(user.id),
        ]);
        const text = manifiesto
          ? `Tu manifiesto "${manifiesto.titulo}" (versión ${manifiesto.version}, ${versiones.length} versión(es)).`
          : 'Todavía no tienes un manifiesto. Empieza con contexto_manifiesto para conversarlo.';
        return { content: [{ type: 'text' as const, text }], structuredContent: { manifiesto, versiones } };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo abrir tu manifiesto: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'ver_version_manifiesto',
    {
      annotations: SOLO_LECTURA,
      title: 'Ver una versión del manifiesto',
      description:
        'Devuelve el contenido de una versión específica del manifiesto (solo lectura). ' +
        'Requiere que el usuario haya iniciado sesión.',
      inputSchema: {
        version: z.number().int().positive().describe('Número de versión a leer'),
      },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'ver_version_manifiesto', input);
      if (!user) return avisoSinUsuario(extra);
      try {
        const manifiesto = await persistence.getManifestoVersion(user.id, input.version);
        const text = manifiesto
          ? `Versión ${manifiesto.version} de tu manifiesto "${manifiesto.titulo}".`
          : `No existe la versión ${input.version}.`;
        return { content: [{ type: 'text' as const, text }], structuredContent: { manifiesto } };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo leer la versión: ${msg}` }], isError: true };
      }
    },
  );

  registerConversacionTools(server, persistence);

  server.registerPrompt(
    'crear_manifiesto',
    {
      title: 'Crear manifiesto de inversión',
      description:
        'Conversación abierta para escribir o refinar el manifiesto de inversión ("Mi Filosofía de Inversión").',
    },
    () => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: CREAR_MANIFIESTO_PROMPT } }] }),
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
          _meta: {
            ui: { csp: { resourceDomains: ['https://unpkg.com', 'https://cdnjs.cloudflare.com'] } },
            // Legacy snake_case alias ChatGPT's current client still reads.
            'openai/widgetCSP': { connect_domains: [], resource_domains: ['https://unpkg.com', 'https://cdnjs.cloudflare.com'] },
          },
        },
      ],
    }),
  );

  registerAppResource(
    server,
    'Manifiesto de inversión',
    MANIFESTO_UI,
    { description: 'Panel del manifiesto de inversión ("Mi Filosofía de Inversión") con historial de versiones.' },
    async () => ({
      contents: [
        {
          uri: MANIFESTO_UI,
          mimeType: RESOURCE_MIME_TYPE,
          text: buildManifiestoAppHtml(),
          // Only the MCP App client (unpkg) loads inside the sandbox.
          _meta: {
            ui: { csp: { resourceDomains: ['https://unpkg.com'] } },
            'openai/widgetCSP': { connect_domains: [], resource_domains: ['https://unpkg.com'] },
          },
        },
      ],
    }),
  );

  registerAppResource(
    server,
    'Canon de inversión',
    CANON_UI,
    { description: 'Panel para explorar el canon de inversión (pensamiento curado de Sabbi) con el estado epistémico de cada ficha.' },
    async () => ({
      contents: [
        {
          uri: CANON_UI,
          mimeType: RESOURCE_MIME_TYPE,
          text: buildCanonAppHtml(),
          // Only the MCP App client (unpkg) loads inside the sandbox.
          _meta: {
            ui: { csp: { resourceDomains: ['https://unpkg.com'] } },
            'openai/widgetCSP': { connect_domains: [], resource_domains: ['https://unpkg.com'] },
          },
        },
      ],
    }),
  );

  return server;
}
