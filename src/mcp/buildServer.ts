import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { buildPortfolioView } from '../domain/portfolio.js';
import { buildMcpAppHtml } from '../ui/panel.js';

/** URI of the MCP App resource that renders the portfolio panel. */
export const DASHBOARD_UI = 'ui://grogu/dashboard';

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
});

/**
 * Create a fully wired MCP server instance (tool + panel UI resource).
 * Pure factory with no I/O side effects, so it can be tested against an
 * in-memory transport without starting the HTTP server.
 */
export function buildServer(): McpServer {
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
    async (input) => {
      const view = buildPortfolioView(input);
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
