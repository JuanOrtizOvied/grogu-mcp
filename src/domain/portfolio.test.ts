import { describe, it, expect } from 'vitest';
import { buildPortfolioView, type PortfolioInput, type Posicion } from './portfolio.js';

function pos(overrides: Partial<Posicion> = {}): Posicion {
  return {
    id: 'p01',
    n: 'NVIDIA Corp.',
    c: 'Renta variable',
    a: 130,
    g: 'EEUU',
    liq: 'Baja',
    ...overrides,
  };
}

describe('buildPortfolioView', () => {
  it('computes total, count and principal class', () => {
    const input: PortfolioInput = {
      titulo: 'Demo',
      posiciones: [
        pos({ id: 'p01', c: 'Renta variable', a: 600 }),
        pos({ id: 'p02', c: 'Renta fija', a: 300 }),
        pos({ id: 'p03', c: 'Renta variable', a: 100 }),
      ],
    };
    const view = buildPortfolioView(input);
    expect(view.total).toBe(1000);
    expect(view.cantidad).toBe(3);
    expect(view.clasePrincipal).toEqual({ clase: 'Renta variable', monto: 700, porcentaje: 70 });
  });

  it('defaults titulo and fills optional fields with safe values', () => {
    const view = buildPortfolioView({ posiciones: [pos()] });
    expect(view.titulo).toBe('Portafolio');
    const p = view.posiciones[0];
    expect(p.ter).toBe(0);
    expect(p.cus).toBe(0);
    expect(p.lock).toBe(0);
    expect(p.cod).toBe('');
    expect(p.mk).toBeNull();
    expect(p.t).toBeNull();
    expect(p.ret).toBeNull();
    expect(p.min).toBeNull();
  });

  it('preserves provided optional fields', () => {
    const view = buildPortfolioView({
      posiciones: [pos({ ret: [0.048, 0.056], ter: 0.0059, cust: 'Core Capital', lock: 24, t: 'IG' })],
    });
    const p = view.posiciones[0];
    expect(p.ret).toEqual([0.048, 0.056]);
    expect(p.ter).toBe(0.0059);
    expect(p.cust).toBe('Core Capital');
    expect(p.lock).toBe(24);
    expect(p.t).toBe('IG');
  });

  it('throws on an empty portfolio', () => {
    expect(() => buildPortfolioView({ posiciones: [] })).toThrow(/al menos una posición/);
  });

  it('throws on a non-positive amount', () => {
    expect(() => buildPortfolioView({ posiciones: [pos({ a: 0 })] })).toThrow(/monto/);
  });

  it('throws on an invalid liquidity bucket', () => {
    // @ts-expect-error intentional invalid value
    expect(() => buildPortfolioView({ posiciones: [pos({ liq: 'Baj' })] })).toThrow(/liq/);
  });

  it('throws on a missing name', () => {
    expect(() => buildPortfolioView({ posiciones: [pos({ n: '' })] })).toThrow(/nombre/);
  });

  it('preserves a valid sub', () => {
    const view = buildPortfolioView({ posiciones: [pos({ sub: 'pub-rv-us-large' })] });
    expect(view.posiciones[0].sub).toBe('pub-rv-us-large');
  });

  it('throws on an unknown sub', () => {
    expect(() => buildPortfolioView({ posiciones: [pos({ sub: 'bogus' })] })).toThrow(
      'posiciones[0].sub: subcategoría desconocida "bogus"',
    );
  });

  it('normalizes an omitted sub to null', () => {
    const view = buildPortfolioView({ posiciones: [pos()] });
    expect(view.posiciones[0].sub).toBeNull();
  });
});
