import { describe, it, expect } from 'vitest';
import { loadInvestorDetail, type InvestorDataDeps } from './investorData.js';
import type { InvestorSummary } from '../db/investors.js';

const investor: InvestorSummary = {
  userId: 'u1',
  oauth_sub: 'tok_aaa',
  email: 'u1@mcp',
  display_name: null,
  created_at: '2026-02-01',
  nombre: 'Juan',
  apellidos: 'Pérez',
  tokenEmail: 'juan@sabbi.io',
  empresa: 'SABBI',
  activo: true,
};

function deps(over: Partial<InvestorDataDeps> = {}): InvestorDataDeps {
  return {
    getInvestor: async () => investor,
    getPortfolio: async () => ({
      items: [
        // metadata carries the position minus the amount, with peso (%) — no monto.
        { producto: 'A', metadata: { n: 'A', c: 'Renta variable', g: 'EEUU', liq: 'Alta', peso: 60 } },
        { producto: 'B', metadata: { n: 'B', c: 'Renta fija', g: 'Perú', liq: 'Media', peso: 40 } },
      ],
    }),
    listInteractions: async () => [
      { id: '2', tool: 'consultar_canon', args: { q: 'x' }, created_at: '2026-03-02' },
    ],
    getManifesto: async () => null,
    listManifestoVersions: async () => [],
    getConversation: async () => ({ turnos: [], temas: [] }),
    ...over,
  };
}

describe('loadInvestorDetail', () => {
  it('returns null when the investor does not exist', async () => {
    const out = await loadInvestorDetail(deps({ getInvestor: async () => null }), 'nope');
    expect(out).toBeNull();
  });

  it('aggregates portfolio (as % weights, never montos), interactions and manifesto data', async () => {
    const out = await loadInvestorDetail(deps(), 'u1');
    expect(out).not.toBeNull();
    expect(out!.investor.nombre).toBe('Juan');
    // Positions reconstructed from peso; the % lives in `a` (amount field reused as weight).
    expect(out!.posiciones.map((p) => p.a)).toEqual([60, 40]);
    // No monto leaks into the positions.
    expect(JSON.stringify(out!.posiciones)).not.toContain('monto');
    expect(out!.interactions[0].tool).toBe('consultar_canon');
  });

  it('tolerates an absent portfolio', async () => {
    const out = await loadInvestorDetail(deps({ getPortfolio: async () => null }), 'u1');
    expect(out!.posiciones).toEqual([]);
  });

  it('attaches the per-product template classification when classifyPositions is provided', async () => {
    const out = await loadInvestorDetail(
      deps({
        classifyPositions: async (posiciones) =>
          posiciones.map((p) => ({
            nombre: p.n,
            peso: p.a,
            leaves: [
              {
                dRow: 59,
                leafId: 'pub-rv-us-large',
                categoria: 'Mercados Públicos',
                rubro: 'Renta Variable Mercados Publicos',
                sub: 'US Large Cap',
                portion: 1,
              },
            ],
            unresolved: [],
          })),
      }),
      'u1',
    );
    expect(out!.clasificacion?.map((c) => c.nombre)).toEqual(['A', 'B']);
    expect(out!.clasificacion?.[0].leaves[0].sub).toBe('US Large Cap');
  });

  it('leaves classification empty (no throw) when classifyPositions is absent', async () => {
    const out = await loadInvestorDetail(deps(), 'u1');
    expect(out!.clasificacion ?? []).toEqual([]);
  });

  it('degrades to empty classification when classifyPositions throws', async () => {
    const out = await loadInvestorDetail(
      deps({
        classifyPositions: async () => {
          throw new Error('LLM down');
        },
      }),
      'u1',
    );
    expect(out!.clasificacion ?? []).toEqual([]);
  });
});
