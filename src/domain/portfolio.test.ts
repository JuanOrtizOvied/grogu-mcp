import { describe, it, expect } from 'vitest';
import { buildPortfolioView, resolverPonderacion, type PortfolioInput, type Posicion } from './portfolio.js';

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
    // Missing is not zero: 0 would read as "no fee" or "no lock-up".
    expect(p.ter).toBeNull();
    expect(p.cus).toBeNull();
    expect(p.lock).toBeNull();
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

  it('keeps a confirmed zero and accepts an unknown liquidity', () => {
    const p = buildPortfolioView({ posiciones: [pos({ ter: 0, cus: null, lock: 0, liq: 'Sin dato' })] }).posiciones[0];
    expect([p.ter, p.cus, p.lock, p.liq]).toEqual([0, null, 0, 'Sin dato']);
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

describe('resolverPonderacion', () => {
  const base = { c: 'Inmuebles', g: 'Perú', liq: 'Baja' as const };

  it('keeps weights as given, without rescaling a partial portfolio', () => {
    const r = resolverPonderacion([{ ...base, n: 'A', peso_pct: 60 }, { ...base, n: 'B', peso_pct: 30 }]);
    expect(r.proporciones).toBe(true);
    expect(r.posiciones.map((p) => p.a)).toEqual([60, 30]);
    expect(r.posiciones[0]).not.toHaveProperty('peso_pct');
  });

  it('keeps amounts mode unchanged', () => {
    const r = resolverPonderacion([{ ...base, n: 'A', a: 0.5 }]);
    expect(r).toEqual({ proporciones: false, posiciones: [{ ...base, n: 'A', a: 0.5 }] });
  });

  it('rejects a mix, a missing value and weights above 100', () => {
    expect(() => resolverPonderacion([{ ...base, n: 'A', a: 1 }, { ...base, n: 'B', peso_pct: 30 }])).toThrow(/todas/);
    expect(() => resolverPonderacion([{ ...base, n: 'A' }])).toThrow(/peso_pct/);
    expect(() => resolverPonderacion([{ ...base, n: 'A', peso_pct: 80 }, { ...base, n: 'B', peso_pct: 30 }])).toThrow(/110/);
    expect(() => resolverPonderacion([{ ...base, n: 'A', peso_pct: 70 }, { ...base, n: 'B', peso_pct: 30.4 }])).not.toThrow();
  });

  it('the main class of a partial portfolio is measured over the whole, not over what was shared', () => {
    const view = buildPortfolioView({ proporciones: true, posiciones: [{ ...base, n: 'A', a: 60 }, { ...base, n: 'B', c: 'Caja', a: 30 }] });
    expect(view.clasePrincipal).toEqual({ clase: 'Inmuebles', monto: 60, porcentaje: 60 });
  });
});
