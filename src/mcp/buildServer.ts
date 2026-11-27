import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { buildPortfolioView } from '../domain/portfolio.js';
import { DASHBOARD_HTML } from '../ui/dashboard.js';

/** URI of the MCP App resource that renders the portfolio dashboard. */
export const DASHBOARD_UI = 'ui://grogu/dashboard';

/**
 * Create a fully wired MCP server instance (tool + UI resource).
 * Pure factory with no I/O side effects, so it can be unit/integration tested
 * against an in-memory transport without starting the HTTP server.
 */
export function buildServer(): McpServer {
  const server = new McpServer({ name: 'grogu-mcp', version: '0.1.0' });

  registerAppTool(
    server,
    'mostrar_dashboard',
    {
      title: 'Mostrar dashboard de portafolio',
      description:
        'Muestra el dashboard visual del portafolio del usuario: total, asignación por categoría y detalle de posiciones. ' +
        'Úsala cuando el portafolio ya esté armado y clasificado, enviando todas las posiciones con su etiqueta, categoría y monto.',
      inputSchema: {
        posiciones: z
          .array(
            z.object({
              etiqueta: z.string().min(1),
              categoria: z.string().min(1),
              monto: z.number().positive(),
            }),
          )
          .min(1),
        moneda: z.string().optional(),
        titulo: z.string().optional(),
      },
      _meta: { ui: { resourceUri: DASHBOARD_UI } },
    },
    async (input) => {
      const view = buildPortfolioView(input);
      const top = view.porCategoria[0];
      const text =
        `Portafolio "${view.titulo}": total ${view.total} ${view.moneda}, ` +
        `${view.cantidad} posiciones. Categoría principal: ${top.categoria} (${top.porcentaje}%).`;
      return { content: [{ type: 'text' as const, text }], structuredContent: { ...view } };
    },
  );

  registerAppResource(
    server,
    'Dashboard de portafolio',
    DASHBOARD_UI,
    { description: 'Dashboard visual del portafolio de inversión.' },
    async () => ({
      contents: [
        {
          uri: DASHBOARD_UI,
          mimeType: RESOURCE_MIME_TYPE,
          text: DASHBOARD_HTML,
          _meta: { ui: { csp: { resourceDomains: ['https://unpkg.com'] } } },
        },
      ],
    }),
  );

  return server;
}
