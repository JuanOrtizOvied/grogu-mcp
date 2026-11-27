import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { buildPortfolioView } from './domain/portfolio.js';
import { DASHBOARD_HTML } from './ui/dashboard.js';

const DASHBOARD_UI = 'ui://grogu/dashboard';

function buildServer(): McpServer {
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

const app = createMcpExpressApp();

app.post('/mcp', async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

const notAllowed = (_req: unknown, res: { status: (c: number) => { json: (b: unknown) => void } }) =>
  res.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed.' },
    id: null,
  });
app.get('/mcp', notAllowed);
app.delete('/mcp', notAllowed);

const PORT = Number(process.env.PORT ?? 3000);
app.listen(PORT, '127.0.0.1', (err?: Error) => {
  if (err) {
    console.error(err.message);
    process.exit(1);
  }
  console.log(`grogu-mcp on http://localhost:${PORT}/mcp`);
});
