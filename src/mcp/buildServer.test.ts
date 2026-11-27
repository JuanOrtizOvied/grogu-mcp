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

  it('lists mostrar_dashboard linked to the dashboard UI resource', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'mostrar_dashboard');
    expect(tool).toBeDefined();
    // registerAppTool links the tool to its UI resource via _meta.
    const meta = tool?._meta as { ui?: { resourceUri?: string } } | undefined;
    expect(meta?.ui?.resourceUri).toBe(DASHBOARD_UI);
  });

  it('callTool returns structuredContent computed by the domain', async () => {
    const result = await client.callTool({
      name: 'mostrar_dashboard',
      arguments: {
        titulo: 'Test',
        moneda: 'USD',
        posiciones: [
          { etiqueta: 'AAPL', categoria: 'Acciones', monto: 600 },
          { etiqueta: 'Bono X', categoria: 'Renta fija', monto: 400 },
        ],
      },
    });
    const sc = result.structuredContent as {
      total: number;
      cantidad: number;
      porCategoria: Array<{ categoria: string; porcentaje: number }>;
    };
    expect(sc.total).toBe(1000);
    expect(sc.cantidad).toBe(2);
    expect(sc.porCategoria[0]).toMatchObject({ categoria: 'Acciones', porcentaje: 60 });
    // Text-only hosts still get a summary.
    expect(Array.isArray(result.content)).toBe(true);
  });

  it('reads the dashboard UI resource as an MCP App HTML document', async () => {
    const { contents } = await client.readResource({ uri: DASHBOARD_UI });
    expect(contents).toHaveLength(1);
    expect(contents[0].mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(String(contents[0].text)).toContain('<!DOCTYPE html>');
  });
});
