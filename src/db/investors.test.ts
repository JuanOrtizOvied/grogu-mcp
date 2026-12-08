import { describe, it, expect } from 'vitest';
import type { QueryExecutor } from './pool.js';
import { listInvestors } from './investors.js';

describe('listInvestors', () => {
  it('joins users to access_tokens identity (LEFT JOIN: unregistered users still appear)', async () => {
    const captured: string[] = [];
    const exec: QueryExecutor = async (sql) => {
      captured.push(sql);
      return {
        rows: [
          {
            id: 'u1',
            oauth_sub: 'tok_aaa',
            email: 'u1@mcp',
            display_name: null,
            created_at: '2026-02-01',
            nombre: 'Juan',
            apellidos: 'Pérez',
            token_email: 'juan@sabbi.io',
            empresa: 'SABBI',
            activo: true,
          },
          {
            id: 'u2',
            oauth_sub: 'tok_bbb',
            email: null,
            display_name: null,
            created_at: '2026-01-01',
            nombre: null,
            apellidos: null,
            token_email: null,
            empresa: null,
            activo: null, // no registered token
          },
        ],
      };
    };
    const out = await listInvestors(exec);
    expect(captured[0]).toMatch(/LEFT JOIN access_tokens/i);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      userId: 'u1',
      oauth_sub: 'tok_aaa',
      nombre: 'Juan',
      apellidos: 'Pérez',
      tokenEmail: 'juan@sabbi.io',
      empresa: 'SABBI',
      activo: true,
    });
    expect(out[1]).toMatchObject({ userId: 'u2', nombre: null, activo: null });
  });
});
