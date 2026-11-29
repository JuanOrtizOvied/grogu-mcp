import { describe, it, expect, vi } from 'vitest';
import { buscarProducto } from './catalogSearch.js';

function row(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    code: 'P-1',
    name: 'Fondo Alpha',
    ticker_isin: null,
    manager: 'Mgr',
    asset_class: [{ name: 'Mercados Privados', slugs: ['mercados-privados'], percentage: 100 }],
    geographic_focus: [{ name: 'Global', slugs: ['global'], percentage: 100 }],
    underlying: [{ name: 'Equity', slugs: ['equity'], percentage: 100 }],
    currency: 'USD',
    investment_horizon: 'Largo',
    score: 1,
    ...over,
  };
}

const fakeExec = (rows: unknown[]) => vi.fn().mockResolvedValue({ rows });

describe('buscarProducto', () => {
  it('returns the product on an exact match, without the score key', async () => {
    const r = await buscarProducto(fakeExec([row({ score: 1 })]), { consulta: 'Fondo Alpha' });
    expect(r.encontrado).toBe(true);
    expect(r.producto?.name).toBe('Fondo Alpha');
    expect(r.producto).not.toHaveProperty('score');
    expect(r.score).toBe(1);
  });

  it('below threshold with candidates, asks Claude to judge them instead of a blind web fallback', async () => {
    const r = await buscarProducto(fakeExec([row({ score: 0.8 })]), { consulta: 'x' });
    expect(r.encontrado).toBe(false);
    expect(r.producto).toBeNull();
    expect(r.candidatos.length).toBeGreaterThan(0);
    // Reframed contract: Claude judges the candidates; the trigram score is only a lexical hint.
    expect(r.mensaje.toLowerCase()).toContain('candidato');
    expect(r.mensaje.toLowerCase()).toMatch(/pista|l[eé]xic|trigrama/);
  });

  it('honors a custom threshold', async () => {
    const r = await buscarProducto(fakeExec([row({ score: 0.8 })]), { consulta: 'x', umbral: 0.7 });
    expect(r.encontrado).toBe(true);
  });

  it('handles no rows', async () => {
    const r = await buscarProducto(fakeExec([]), { consulta: 'x' });
    expect(r.encontrado).toBe(false);
    expect(r.score).toBeNull();
    expect(r.candidatos).toEqual([]);
    expect(r.mensaje).toContain('web');
  });

  it('passes [consulta, ticker ?? "", limite] to the executor', async () => {
    const exec = fakeExec([]);
    await buscarProducto(exec, { consulta: '  Foo  ' });
    expect(exec.mock.calls[0][1]).toEqual(['Foo', '', 10]);
    await buscarProducto(exec, { consulta: 'Foo', ticker_isin: 'US123', limite: 3 });
    expect(exec.mock.calls[1][1]).toEqual(['Foo', 'US123', 3]);
  });

  it('rejects an empty or whitespace consulta', async () => {
    await expect(buscarProducto(fakeExec([]), { consulta: '   ' })).rejects.toThrow('consulta es obligatoria');
  });

  it('rejects invalid umbral and limite', async () => {
    await expect(buscarProducto(fakeExec([]), { consulta: 'x', umbral: 1.5 })).rejects.toThrow();
    await expect(buscarProducto(fakeExec([]), { consulta: 'x', limite: 0 })).rejects.toThrow();
  });

  it('coerces string scores and passes jsonb fields through unchanged', async () => {
    const src = row({ score: '0.97' });
    const r = await buscarProducto(fakeExec([src]), { consulta: 'x' });
    expect(r.score).toBe(0.97);
    expect(r.producto?.asset_class).toEqual(src.asset_class);
    expect(r.producto?.geographic_focus).toEqual(src.geographic_focus);
    expect(r.producto?.underlying).toEqual(src.underlying);
  });

  it('not-found message points to consultar_taxonomia for the sub leaf', async () => {
    const r = await buscarProducto(fakeExec([]), { consulta: 'x' });
    expect(r.mensaje).toContain('consultar_taxonomia');
  });

  it('low-confidence message points to consultar_taxonomia for the sub leaf', async () => {
    const r = await buscarProducto(fakeExec([row({ score: 0.8 })]), { consulta: 'x' });
    expect(r.mensaje).toContain('consultar_taxonomia');
  });
});
