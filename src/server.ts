import "dotenv/config";
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import type { RequestHandler } from 'express';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { buildServer } from './mcp/buildServer.js';
import { createAuth0Verifier } from './auth/auth0Verifier.js';
import { loadSecrets } from './config/secrets.js';

async function main(): Promise<void> {
  await loadSecrets();
  // Streamable HTTP entrypoint. Every MCP message arrives as a POST to /mcp.
  // Stateless: each request gets a fresh server instance (sessionIdGenerator: undefined).
  const PORT = Number(process.env.PORT ?? 3000);
  const AUTH_ENABLED = process.env.AUTH_ENABLED === 'true';
  const PUBLIC_URL = (process.env.PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/$/, '');
  const METADATA_PATH = '/.well-known/oauth-protected-resource';

  // Allow the configured public host (e.g. an HTTPS tunnel) plus localhost through the SDK's
  // DNS-rebinding Host check. The SDK compares hostnames WITHOUT ports, so use .hostname.
  const allowedHosts = [new URL(PUBLIC_URL).hostname, 'localhost', '127.0.0.1', '[::1]'];
  const app = createMcpExpressApp({ allowedHosts });

  const mcpHandlers: RequestHandler[] = [];
  if (AUTH_ENABLED) {
    const verifier = createAuth0Verifier();
    mcpHandlers.push(requireBearerAuth({ verifier, resourceMetadataUrl: `${PUBLIC_URL}${METADATA_PATH}` }));
    // RFC 9728 protected resource metadata.
    app.get(METADATA_PATH, (_req, res) => {
      res.json({ resource: `${PUBLIC_URL}/mcp`, authorization_servers: [process.env.AUTH0_ISSUER] });
    });
  }

  app.post('/mcp', ...mcpHandlers, async (req, res) => {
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

  app.listen(PORT, '127.0.0.1', (err?: Error) => {
    if (err) {
      console.error(err.message);
      process.exit(1);
    }
    console.log(`grogu-mcp on http://localhost:${PORT}/mcp`);
  });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
