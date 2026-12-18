import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { TAXONOMY } from '../domain/taxonomy.js';
import { buildPortfolioView } from '../domain/portfolio.js';
import { buildMcpAppHtml, dashboardVersion } from '../ui/panel.js';
import { buildManifiestoAppHtml, manifiestoVersion } from '../ui/manifiesto.js';
import { buildCanonAppHtml, canonVersion } from '../ui/canon.js';
import { generarExcelBase64 } from '../excel/generate.js';
import {
  buscarProducto,
  type BuscarOpts,
  type CatalogSearchResult,
  type CatalogProduct,
} from '../db/catalogSearch.js';
import { poolExecutor } from '../db/pool.js';
import { getSeriesReturnByName, type SeriesReturn } from '../db/seriesReturns.js';
import { getLeafByName, CROSSWALK } from '../db/classifyProduct.js';
import { classifyPositionsToTemplate, type PositionClassification } from '../domain/lookThrough.js';
import { composeLeafClassifier, makeLlmLeafClassifier } from '../domain/leafClassifier.js';
import { formatBreakdown } from '../domain/breakdown.js';
import { consultarCanon, type CanonOpts, type CanonSearchResult } from '../db/canonSearch.js';
import { canonExecutor } from '../db/canonPool.js';
import { embed } from '../embeddings/openai.js';
import { groguExecutor } from '../db/groguPool.js';
import { upsertUser } from '../db/users.js';
import { logInteraction } from '../db/interactions.js';
import { savePortfolio, getPortfolio } from '../db/portfolios.js';
import {
  saveManifestoVersion,
  getLatestManifesto,
  listManifestoVersions,
  getManifestoVersion,
  restoreManifestoVersion,
  MANIFESTO_SECTION_KEYS,
  type ManifestoSections,
} from '../db/manifestos.js';
import {
  getInterview,
  saveInterview,
  resetInterview,
} from '../db/manifestoInterview.js';
import { pasoEntrevista } from '../domain/manifiestoEntrevista.js';
import {
  recordToolCall,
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
  a: z.number().positive().describe('Monto en USD millones'),
  g: z.string().min(1).describe('Geografía'),
  liq: z.enum(['Alta', 'Media', 'Baja']).describe('Liquidez / horizonte'),
  mk: z.string().nullish().describe('Mercado (solo Renta variable)'),
  t: z.string().nullish().describe('Tema'),
  // Array of exactly 2 numbers [min, max]. NOT z.tuple: tuples emit JSON Schema with
  // array-form `items` ([{...},{...}]), which ChatGPT's Apps SDK validator rejects
  // ("Invalid MCP tool schema"). A single-schema array with length 2 is equivalent and valid.
  ret: z.array(z.number()).length(2).nullish().describe('Rango de retorno anual [min, max]'),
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

/** Server-level guidance sent to clients on initialize. */
const SERVER_INSTRUCTIONS = `Este servidor ayuda a una persona a (1) construir y visualizar su portafolio de inversión y (2) redactar su manifiesto de inversión ("Mi Filosofía de Inversión").

Flujo recomendado:
1. PRIMERO invitá a la persona a construir su portafolio: clasificá cada posición con buscar_producto y consultar_taxonomia, y armá el portafolio con mostrar_dashboard (que además lo guarda). Cuando una posición matchee un producto del catálogo con buscar_producto, incluí en esa posición los campos asset_class y underlying copiados TAL CUAL del resultado (se muestran en las columnas Clase y Tema del panel). Después de mostrar el dashboard, NO cierres la conversación por tu cuenta: preguntá si quiere agregar más posiciones o si prefiere pasar a crear su manifiesto, y esperá su respuesta.
2. UNA VEZ que el portafolio esté construido, invitá a la persona a crear su manifiesto de inversión usando la prompt "crear_manifiesto". Al terminar, guardalo con guardar_manifiesto; se puede releer con mi_manifiesto.
3. EN CUALQUIER MOMENTO, si la persona quiere conocer, indagar o investigar el pensamiento curado de Sabbi, abrí el panel del canon con mostrar_canon (o consultá en texto con consultar_canon). Respetá siempre el "estado" de cada ficha: CONSENSO es visión compartida; TESIS_SABBI es una tesis propia de Sabbi, NO consenso; ABIERTA es un tema sin cerrar. Señalá contraargumentos y conflictos.

Reglas: no des asesoría financiera ni recomiendes productos; usá solo las cifras reales del portafolio; no inventes datos.`;

/** Guided prompt that walks the user through writing their investment manifesto. */
const CREAR_MANIFIESTO_PROMPT = `Vas a ayudar a la persona a escribir su manifiesto de inversión ("Mi Filosofía de Inversión") en ~10-15 minutos, UNA pregunta a la vez. Requisito: ya construyó su portafolio; si no, invitala a construirlo primero con mostrar_dashboard.

Paso 1 — Contexto. Llamá a mi_portafolio para traer las cifras reales (las vas a usar en la sección "Lo que digo y lo que tengo"). Si la persona ya tiene un manifiesto guardado y solo quiere ajustarlo, saltá al Paso 4: editá el texto y previsualizá, sin repetir la entrevista.

Paso 2 — Entrevista guiada y ADAPTATIVA, UNA pregunta a la vez (tool entrevista_manifiesto). VOS redactás cada pregunta, adaptada a esta persona y a su portafolio; el servidor controla que sea una a la vez. NUNCA muestres más de una pregunta ni adelantes las siguientes.
- Primera pregunta: llamá a entrevista_manifiesto con "siguiente_pregunta" (la que redactaste) y "seccion" (la que alimenta). Hacé EXACTAMENTE esa pregunta y PARÁ. Esperá a que la persona responda.
- Cada turno siguiente: llamá a entrevista_manifiesto con "respuesta" (lo que dijo a la pregunta anterior) Y "siguiente_pregunta"+"seccion" (la próxima que redactaste). Repetí.
- El servidor GATEA: solo acepta UNA pregunta pendiente a la vez. Si mandás una pregunta nueva sin la "respuesta" de la anterior, la rechaza. Nunca llames la tool dos veces sin una respuesta real de la persona en el medio.
- Guiate por "faltantes"/"cubiertas" que devuelve la tool: cubrí las 5 secciones (al menos una pregunta por sección) — filosofia, digo_vs_tengo, me_formo, principios, puntos_ciegos. Podés profundizar con más de una pregunta por sección si hace falta.
- Temas sugeridos por sección (adaptá el fraseo a la persona, NO los uses literales): filosofia → su filosofía en una frase; digo_vs_tengo → cómo describiría el portafolio que cree tener (para contrastar con las cifras reales); me_formo → una experiencia o persona que marcó su forma de invertir; principios → reglas que sigue de verdad, algo que nunca haría; puntos_ciegos → qué le quita el sueño, preguntas sin resolver.
- Si responde corto, seguí; no insistas. Cuando la tool devuelva completo=true, ya cubriste las 5 secciones y tenés el material (campo "respuestas") para redactar.

Paso 3 — Cuestioná su portafolio (opcional, 2 o 3 puntos, UNA pregunta a la vez). Con las cifras de mi_portafolio, preguntá por lo que más llame la atención: contradicciones (lo que dice vs. lo que tiene), la posición más grande, concentración (activo, país, moneda), liquidez, límites, lo que más le preocupa. No es para corregir, sino para que explique sus decisiones.

Paso 4 — Redactá y PREVISUALIZÁ el borrador. Escribí las 5 secciones en prosa, primera persona, sin viñetas, ~400-500 palabras en total, con estas claves: filosofia (tu filosofía en una frase); digo_vs_tengo (portafolio descrito vs. real con cifras, y lo que respondió al cuestionarlo); me_formo (1 o 2 experiencias concretas y su aprendizaje); principios (propósito, principios que aplica de verdad, reglas concretas); puntos_ciegos (puntos ciegos y preguntas abiertas). Antes de guardar, llamá a mostrar_manifiesto pasando esas "secciones" para que la persona VEA el borrador en el panel de la derecha.

Paso 5 — Guardá. Preguntale si lo guarda así o quiere ajustar algo (es la versión 1.0, no la definitiva). Cuando confirme, guardá con guardar_manifiesto pasando las 5 secciones en "secciones". Cada guardado crea una versión nueva (no sobrescribe); puede ver el historial con historial_manifiesto y volver a una versión anterior con restaurar_manifiesto. Al guardar se cierra la entrevista; para otra ronda, empieza de nuevo.

Reglas: usá las cifras reales del portafolio (si la persona describe otra cosa, mostrá ambas); usá solo lo que la persona dijo o lo que ya sabés, no inventes; señalá contradicciones sin juzgar; no recomiendes productos ni des asesoría financiera.`;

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
    savePortfolio: (uid, items) => savePortfolio(groguExecutor, uid, items),
    getPortfolio: (uid) => getPortfolio(groguExecutor, uid),
    saveManifesto: (uid, m) => saveManifestoVersion(groguExecutor, uid, m),
    getManifesto: (uid) => getLatestManifesto(groguExecutor, uid),
    listManifestoVersions: (uid) => listManifestoVersions(groguExecutor, uid),
    getManifestoVersion: (uid, v) => getManifestoVersion(groguExecutor, uid, 'default', v),
    restoreManifesto: (uid, v) => restoreManifestoVersion(groguExecutor, uid, 'default', v),
    getInterview: (uid) => getInterview(groguExecutor, uid),
    saveInterview: (uid, s) => saveInterview(groguExecutor, uid, s),
    resetInterview: (uid) => resetInterview(groguExecutor, uid),
  };
  const server = new McpServer({ name: 'grogu-mcp', version: '0.1.0' }, { instructions: SERVER_INSTRUCTIONS });

  registerAppTool(
    server,
    'mostrar_dashboard',
    {
      title: 'Mostrar dashboard de portafolio',
      description:
        'Muestra el panel visual del portafolio (vistas global, temas, activos, custodios y comisiones). ' +
        'Envía las posiciones para construirlo; o llamala SIN posiciones para abrir el portafolio ya guardado ' +
        'del usuario autenticado (p. ej. "muéstrame mi portafolio").',
      inputSchema: {
        posiciones: z
          .array(posicionSchema)
          .optional()
          .describe('Posiciones del portafolio. Si se omite, se usa el portafolio guardado del usuario autenticado.'),
        titulo: z.string().optional().describe('Título del portafolio'),
      },
      // `ui.resourceUri` is the MCP Apps standard (Claude). `openai/outputTemplate`
      // is the ChatGPT Apps SDK compatibility alias — same URI, so one panel renders on both hosts.
      _meta: { ui: { resourceUri: DASHBOARD_UI }, 'openai/outputTemplate': DASHBOARD_UI },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mostrar_dashboard', input);
      let posiciones = (input.posiciones ?? []) as Posicion[];
      const fromSaved = posiciones.length === 0;
      // No positions supplied: fall back to the authenticated user's saved portfolio.
      if (fromSaved && user) {
        try {
          const saved = await persistence.getPortfolio(user.id);
          posiciones = itemsToPosiciones(saved?.items ?? []);
        } catch (e) {
          console.error('getPortfolio error (ignored):', e instanceof Error ? e.message : e);
        }
      }
      if (posiciones.length === 0) {
        const text = user
          ? 'Todavía no tienes un portafolio guardado. Enviá tus posiciones para construirlo.'
          : 'No se enviaron posiciones y no hay sesión iniciada. Inicia sesión para ver tu portafolio guardado, o envía las posiciones.';
        return { content: [{ type: 'text' as const, text }] };
      }
      // Best-effort: override ret with the authoritative series return, matched by name.
      await Promise.all(
        posiciones.map(async (p) => {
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
          // Clase/Tema columns show boba's asset_class/underlying breakdowns (with %).
          // The model is the semantic matcher: it copies these from buscar_producto into
          // the position. We only format them; null (absent/invalid) → the panel falls
          // back to the single class/theme the model sent.
          p.claseDetalle = formatBreakdown(p.asset_class);
          p.temaDetalle = formatBreakdown(p.underlying);
        }),
      );
      const view = buildPortfolioView({ posiciones, titulo: input.titulo });
      // Persist only fresh positions; viewing the saved portfolio does not re-save.
      if (user && !fromSaved) {
        try {
          let items = mapPositionsToItems(posiciones);
          // Persist the Excel-template homologation (categoría/subcategoría) per product.
          try {
            items = mergeClasificacion(items, await classifyPositions(posiciones));
          } catch (e) {
            console.error('classifyPositions error (ignored):', e instanceof Error ? e.message : e);
          }
          await persistence.savePortfolio(user.id, items);
        } catch (e) {
          console.error('savePortfolio error (ignored):', e instanceof Error ? e.message : e);
        }
      }
      const cp = view.clasePrincipal;
      // On reload the amounts are not stored (confidential): the panel shows proportions (%),
      // and `a` carries each position's weight. Never report an absolute USD figure here.
      const resumen = fromSaved
        ? `Panel de "${view.titulo}" (portafolio guardado): ${view.cantidad} posiciones. ` +
          `Los montos NO se almacenan (son confidenciales), así que se muestran PONDERACIONES (%). ` +
          `Clase principal: ${cp.clase} (${cp.porcentaje}%). No menciones montos en USD: no están disponibles. `
        : `Panel de "${view.titulo}": ${view.cantidad} posiciones, total USD ${view.total} M. ` +
          `Clase principal: ${cp.clase} (${cp.porcentaje}%). `;
      const text =
        resumen +
        `SIGUIENTE PASO (hacelo ahora, no cierres la conversación): preguntale a la persona si quiere ` +
        `agregar más posiciones al portafolio, o si prefiere pasar a crear su manifiesto de inversión ` +
        `("Mi Filosofía de Inversión", prompt crear_manifiesto, que luego se guarda con guardar_manifiesto). ` +
        `Esperá su respuesta antes de seguir.`;
      return {
        content: [{ type: 'text' as const, text }],
        structuredContent: { titulo: view.titulo, posiciones: view.posiciones, proporciones: fromSaved },
      };
    },
  );

  server.registerTool(
    'version_dashboard',
    {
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
        return { content: [{ type: 'text' as const, text: serializarCanon(r) }], structuredContent: r as unknown as Record<string, unknown> };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo consultar el canon: ${msg}` }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    'mostrar_canon',
    {
      title: 'Explorar el canon de inversión',
      description:
        'Abre el PANEL visual del canon de inversión (pensamiento curado de Sabbi) para que la persona lo explore. ' +
        'Hace la misma búsqueda semántica que consultar_canon pero además renderiza las fichas con su ESTADO ' +
        'epistémico visible (CONSENSO, TESIS_SABBI, CONSENSO_CONDICIONADO, ABIERTA), contraargumentos y conflictos. ' +
        'Usala cuando la persona quiera conocer, indagar o investigar el canon. Respetá el estado: una TESIS_SABBI no es consenso.',
      inputSchema: {
        consulta: z.string().min(1).describe('Pregunta o concepto a explorar en el canon'),
        limite: z.number().int().positive().default(5).describe('Máximo de fichas, default 5'),
        estado: z.string().optional().describe('Filtrar por estado (p. ej. CONSENSO, TESIS_SABBI, ABIERTA)'),
      },
      _meta: { ui: { resourceUri: CANON_UI }, 'openai/outputTemplate': CANON_UI },
    },
    async (input, extra) => {
      await recordToolCall(persistence, extra, 'mostrar_canon', input);
      try {
        const r = await canon(input);
        const text =
          `Canon: ${r.candidatos.length} ficha(s) para "${r.consulta}". ` +
          `Respetá el "estado" de cada ficha (una TESIS_SABBI no es consenso) y señalá contraargumentos/conflictos.`;
        return { content: [{ type: 'text' as const, text }], structuredContent: r as unknown as Record<string, unknown> };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo abrir el canon: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'version_canon',
    {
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
        const posiciones = itemsToPosiciones(items);
        const text = items.length
          ? `Tu portafolio guardado tiene ${items.length} posiciones. Podés abrirlo con mostrar_dashboard (sin argumentos).`
          : 'Todavía no tienes un portafolio guardado.';
        return { content: [{ type: 'text' as const, text }], structuredContent: { items, posiciones } };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo leer tu portafolio: ${msg}` }], isError: true };
      }
    },
  );

  server.registerTool(
    'guardar_manifiesto',
    {
      title: 'Guardar manifiesto de inversión',
      description:
        'Guarda (o actualiza) el manifiesto de inversión del usuario autenticado ("Mi Filosofía de Inversión"). ' +
        'Requiere que el usuario haya iniciado sesión. Cada guardado incrementa la versión.',
      inputSchema: {
        secciones: z
          .object({
            filosofia: z.string().describe('Sección 1: mi filosofía en una frase'),
            digo_vs_tengo: z.string().describe('Sección 2: lo que digo y lo que tengo (descrito vs. real)'),
            me_formo: z.string().describe('Sección 3: lo que me formó'),
            principios: z.string().describe('Sección 4: mis principios y reglas'),
            puntos_ciegos: z.string().describe('Sección 5: puntos ciegos y preguntas abiertas'),
          })
          .describe('Las 5 secciones del manifiesto (prosa, primera persona)'),
        titulo: z.string().optional().describe('Título; por defecto "Mi Filosofía de Inversión"'),
      },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'guardar_manifiesto', input);
      if (!user) {
        return {
          content: [{ type: 'text' as const, text: 'No hay identidad disponible: el usuario no está autenticado.' }],
        };
      }
      try {
        const r = await persistence.saveManifesto(user.id, { titulo: input.titulo, secciones: input.secciones });
        // The manifesto is saved: close the guided interview so a new round starts fresh.
        try {
          await persistence.resetInterview(user.id);
        } catch (e) {
          console.error('resetInterview error (ignored):', e instanceof Error ? e.message : e);
        }
        return {
          content: [{ type: 'text' as const, text: `Manifiesto guardado (versión ${r.version}).` }],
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
      title: 'Mi manifiesto guardado',
      description:
        'Devuelve la última versión del manifiesto de inversión del usuario autenticado, con sus 5 secciones. ' +
        'Requiere que el usuario haya iniciado sesión.',
      inputSchema: {},
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'mi_manifiesto', input ?? {});
      if (!user) {
        return {
          content: [{ type: 'text' as const, text: 'No hay identidad disponible: el usuario no está autenticado.' }],
        };
      }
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
      title: 'Historial de versiones del manifiesto',
      description:
        'Lista las versiones guardadas del manifiesto del usuario autenticado (más reciente primero). ' +
        'Requiere que el usuario haya iniciado sesión.',
      inputSchema: {},
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'historial_manifiesto', input ?? {});
      if (!user) {
        return {
          content: [{ type: 'text' as const, text: 'No hay identidad disponible: el usuario no está autenticado.' }],
        };
      }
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
      if (!user) {
        return {
          content: [{ type: 'text' as const, text: 'No hay identidad disponible: el usuario no está autenticado.' }],
        };
      }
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
      title: 'Mostrar manifiesto de inversión',
      description:
        'Abre el panel visual del manifiesto ("Mi Filosofía de Inversión") con sus 5 secciones y el historial de versiones. ' +
        'Sin argumentos muestra el manifiesto GUARDADO (requiere sesión iniciada). Pasá "secciones" (parciales) para ' +
        'previsualizar un BORRADOR en el panel ANTES de guardarlo (espejo de mostrar_dashboard).',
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
        if (user) {
          try {
            versiones = await persistence.listManifestoVersions(user.id);
          } catch (e) {
            console.error('listManifestoVersions error (ignored):', e instanceof Error ? e.message : e);
          }
        }
        const secciones = MANIFESTO_SECTION_KEYS.reduce((acc, k) => {
          acc[k] = typeof draft[k] === 'string' ? (draft[k] as string) : '';
          return acc;
        }, {} as ManifestoSections);
        const manifiesto = {
          titulo: (input.titulo ?? '').trim() || 'Mi Filosofía de Inversión',
          secciones,
          version: (versiones[0]?.version ?? 0) + 1,
          createdAt: new Date().toISOString(),
        };
        return {
          content: [{ type: 'text' as const, text: `Borrador del manifiesto "${manifiesto.titulo}" (sin guardar).` }],
          structuredContent: { manifiesto, versiones },
        };
      }
      if (!user) {
        return {
          content: [{ type: 'text' as const, text: 'No hay identidad disponible: el usuario no está autenticado.' }],
        };
      }
      try {
        const [manifiesto, versiones] = await Promise.all([
          persistence.getManifesto(user.id),
          persistence.listManifestoVersions(user.id),
        ]);
        const text = manifiesto
          ? `Tu manifiesto "${manifiesto.titulo}" (versión ${manifiesto.version}, ${versiones.length} versión(es)).`
          : 'Todavía no tienes un manifiesto. Usá la guía crear_manifiesto para escribirlo.';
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
      if (!user) {
        return {
          content: [{ type: 'text' as const, text: 'No hay identidad disponible: el usuario no está autenticado.' }],
        };
      }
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

  server.registerTool(
    'entrevista_manifiesto',
    {
      title: 'Entrevista guiada del manifiesto (adaptativa + gate)',
      description:
        'Conduce la entrevista del manifiesto UNA pregunta a la vez. VOS redactás cada pregunta, adaptada a la persona y ' +
        'a su portafolio, y la mandás en "siguiente_pregunta" con su "seccion" (una de: filosofia, digo_vs_tengo, ' +
        'me_formo, principios, puntos_ciegos). Mandá "respuesta" con lo que dijo la persona para registrar la pregunta ' +
        'pendiente. Flujo normal por turno: "respuesta" (a la pregunta anterior) + "siguiente_pregunta"+"seccion" (la próxima). ' +
        'El servidor GATEA: solo puede haber UNA pregunta pendiente a la vez; si mandás una pregunta nueva sin registrar ' +
        'la respuesta de la anterior, la rechaza. Devuelve "faltantes"/"cubiertas" (de las 5 secciones) para guiarte y ' +
        'completo=true cuando las 5 tienen al menos una respuesta. Hacé UNA pregunta por turno y esperá a la persona. ' +
        'Requiere sesión iniciada.',
      inputSchema: {
        respuesta: z
          .string()
          .optional()
          .describe('Lo que dijo la persona en respuesta a la pregunta PENDIENTE. Se registra contra esa pregunta.'),
        siguiente_pregunta: z
          .string()
          .optional()
          .describe('La próxima pregunta (redactada por vos, adaptada a la persona). Requiere "seccion".'),
        seccion: z
          .enum(MANIFESTO_SECTION_KEYS as [string, ...string[]])
          .optional()
          .describe('Sección que alimenta "siguiente_pregunta": una de las 5 canónicas.'),
      },
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'entrevista_manifiesto', input ?? {});
      if (!user) {
        return {
          content: [{ type: 'text' as const, text: 'No hay identidad disponible: el usuario no está autenticado.' }],
        };
      }
      try {
        const state = await persistence.getInterview(user.id);
        const current = { answers: state?.answers ?? [], pending: state?.pending ?? null };
        const paso = pasoEntrevista(current, {
          respuesta: input?.respuesta,
          siguientePregunta: input?.siguiente_pregunta,
          seccion: input?.seccion,
        });

        if (!paso.ok) {
          return {
            content: [{ type: 'text' as const, text: paso.error! }],
            structuredContent: {
              ok: false,
              error: paso.error,
              pending: paso.pending,
              cubiertas: paso.cubiertas,
              faltantes: paso.faltantes,
              completo: paso.completo,
            },
            isError: true,
          };
        }

        await persistence.saveInterview(user.id, paso.state);

        // There is a question awaiting an answer: hand it back so Claude asks exactly it.
        if (paso.pending) {
          return {
            content: [{ type: 'text' as const, text: paso.pending.pregunta }],
            structuredContent: {
              ok: true,
              completo: paso.completo,
              pending: paso.pending,
              cubiertas: paso.cubiertas,
              faltantes: paso.faltantes,
            },
          };
        }

        // No pending question. Either the interview is complete, or Claude just
        // recorded an answer and must author the next question for a missing section.
        if (paso.completo) {
          return {
            content: [
              {
                type: 'text' as const,
                text: 'Entrevista completa: las 5 secciones tienen material. Ya podés redactar el borrador y previsualizarlo con mostrar_manifiesto.',
              },
            ],
            structuredContent: {
              ok: true,
              completo: true,
              cubiertas: paso.cubiertas,
              faltantes: paso.faltantes,
              respuestas: paso.state.answers,
            },
          };
        }
        return {
          content: [
            {
              type: 'text' as const,
              text: `Respuesta registrada. Secciones que faltan: ${paso.faltantes.join(', ')}. Redactá la próxima pregunta y mandala en "siguiente_pregunta" con su "seccion".`,
            },
          ],
          structuredContent: {
            ok: true,
            completo: false,
            pending: null,
            cubiertas: paso.cubiertas,
            faltantes: paso.faltantes,
          },
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: 'text' as const, text: `No se pudo continuar la entrevista: ${msg}` }], isError: true };
      }
    },
  );

  server.registerPrompt(
    'crear_manifiesto',
    {
      title: 'Crear manifiesto de inversión',
      description:
        'Guía para redactar el manifiesto de inversión ("Mi Filosofía de Inversión") a partir del portafolio ya construido.',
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
