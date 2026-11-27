import "dotenv/config";
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { buildServer } from './mcp/buildServer.js';

// Streamable HTTP entrypoint. Every MCP message arrives as a POST to /mcp.
// Stateless: each request gets a fresh server instance (sessionIdGenerator: undefined).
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
