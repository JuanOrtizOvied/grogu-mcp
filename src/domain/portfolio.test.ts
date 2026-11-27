import { describe, expect, it } from 'vitest';
import { buildPortfolioView } from './portfolio.js';

describe('buildPortfolioView', () => {
  it('handles a single position as 100%', () => {
    const view = buildPortfolioView({
      posiciones: [{ etiqueta: 'VOO', categoria: 'Renta variable', monto: 12500 }],
    });
    expect(view.total).toBe(12500);
    expect(view.cantidad).toBe(1);
    expect(view.posiciones[0].porcentaje).toBe(100);
    expect(view.porCategoria).toEqual([
      { categoria: 'Renta variable', monto: 12500, porcentaje: 100 },
    ]);
  });

  it('computes totals and percentages for multiple positions', () => {
    const view = buildPortfolioView({
      posiciones: [
        { etiqueta: 'VOO', categoria: 'Renta variable', monto: 5000 },
        { etiqueta: 'BND', categoria: 'Renta fija', monto: 3000 },
        { etiqueta: 'Oro', categoria: 'Commodities', monto: 2000 },
      ],
    });
    expect(view.total).toBe(10000);
    expect(view.cantidad).toBe(3);
    expect(view.posiciones.map((p) => p.porcentaje)).toEqual([50, 30, 20]);
  });

  it('rounds percentages to two decimals', () => {
    const view = buildPortfolioView({
      posiciones: [
        { etiqueta: 'A', categoria: 'X', monto: 1 },
        { etiqueta: 'B', categoria: 'Y', monto: 2 },
      ],
    });
    expect(view.posiciones.map((p) => p.porcentaje)).toEqual([66.67, 33.33]);
  });

  it('groups positions of the same category', () => {
    const view = buildPortfolioView({
      posiciones: [
        { etiqueta: 'VOO', categoria: 'Renta variable', monto: 4000 },
        { etiqueta: 'QQQ', categoria: 'Renta variable', monto: 2000 },
        { etiqueta: 'BND', categoria: 'Renta fija', monto: 4000 },
      ],
    });
    expect(view.porCategoria).toHaveLength(2);
    const rv = view.porCategoria.find((c) => c.categoria === 'Renta variable');
    expect(rv).toEqual({ categoria: 'Renta variable', monto: 6000, porcentaje: 60 });
  });

  it('sorts categories and positions descending by amount', () => {
    const view = buildPortfolioView({
      posiciones: [
        { etiqueta: 'Oro', categoria: 'Commodities', monto: 1000 },
        { etiqueta: 'VOO', categoria: 'Renta variable', monto: 7000 },
        { etiqueta: 'BND', categoria: 'Renta fija', monto: 2000 },
      ],
    });
    expect(view.posiciones.map((p) => p.etiqueta)).toEqual(['VOO', 'BND', 'Oro']);
    expect(view.porCategoria.map((c) => c.categoria)).toEqual([
      'Renta variable',
      'Renta fija',
      'Commodities',
    ]);
  });

  it('applies defaults for moneda and titulo', () => {
    const view = buildPortfolioView({
      posiciones: [{ etiqueta: 'VOO', categoria: 'Renta variable', monto: 100 }],
    });
    expect(view.moneda).toBe('USD');
    expect(view.titulo).toBe('Mi portafolio');
  });

  it('accepts overrides for moneda and titulo', () => {
    const view = buildPortfolioView({
      posiciones: [{ etiqueta: 'VOO', categoria: 'Renta variable', monto: 100 }],
      moneda: 'EUR',
      titulo: 'Portafolio de Ana',
    });
    expect(view.moneda).toBe('EUR');
    expect(view.titulo).toBe('Portafolio de Ana');
  });

  it('throws on an empty positions array', () => {
    expect(() => buildPortfolioView({ posiciones: [] })).toThrow();
  });

  it('throws when monto is zero, negative or not finite', () => {
    for (const monto of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        buildPortfolioView({ posiciones: [{ etiqueta: 'X', categoria: 'Y', monto }] }),
      ).toThrow();
    }
  });
});
