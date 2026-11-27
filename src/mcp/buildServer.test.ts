import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { buildServer, DASHBOARD_UI } from './buildServer.js';

/**
 * Integration test of the MCP wiring over an in-memory transport.
 * Verifies the protocol surface (tool listing, tool call, resource read)
 * without starting the HTTP server or needing a real client.
 */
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
      posiciones: Array<{ n: string; ter: number }>;
    };
    expect(sc.titulo).toBe('Test');
    expect(sc.posiciones).toHaveLength(2);
    // Optional fields are normalized with safe defaults for the panel.
    expect(sc.posiciones[0].ter).toBe(0);
    expect(Array.isArray(result.content)).toBe(true);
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
