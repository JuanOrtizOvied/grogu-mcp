import { describe, it, expect } from 'vitest';
import XlsxPopulate from 'xlsx-populate';
import { readFileSync } from 'node:fs';
import { CATEGORIAS_PLANTILLA, estructuraPortafolio } from './estructuraPlantilla.js';
import { TAXONOMY } from './taxonomy.js';
import type { Posicion } from './portfolio.js';

const texto = (v: unknown) => (v == null ? '' : String(v).trim());

describe('estructuraPortafolio: names match the Excel template', () => {
  it('uses the exact section, group and line labels of plantilla.xlsx', async () => {
    const bytes = readFileSync(new URL('../excel/plantilla.xlsx', import.meta.url));
    const ws = (await XlsxPopulate.fromDataAsync(bytes)).sheet('Sheet1');
    const secciones = new Map<string, string>();
    for (let r = 1; r <= 120; r++) {
      const b = texto(ws.cell(`B${r}`).value());
      if (/^0\d$/.test(b)) secciones.set(b, texto(ws.cell(`C${r}`).value()));
    }

    const { categorias } = estructuraPortafolio([]);
    expect(categorias.map((c) => [c.numero, c.nombre])).toEqual([...secciones.entries()]);

    const porId = new Map(TAXONOMY.map((l) => [l.id, l]));
    let grupoVigente = '';
    for (const c of categorias) {
      for (const s of c.subcategorias) {
        const fila = porId.get(s.id)!.dRow;
        const b = texto(ws.cell(`B${fila}`).value());
        if (b) grupoVigente = b;
        expect(s.nombre).toBe(texto(ws.cell(`C${fila}`).value()));
        expect(s.grupo).toBe(grupoVigente);
      }
    }
  });

  it('lists every section and every template line, in template order', () => {
    const { categorias } = estructuraPortafolio([]);
    expect(categorias).toHaveLength(CATEGORIAS_PLANTILLA.length);
    expect(categorias.flatMap((c) => c.subcategorias.map((s) => s.id))).toEqual(TAXONOMY.map((l) => l.id));
  });
});

describe('estructuraPortafolio: weights', () => {
  const pos = (n: string, a: number, extra: Partial<Posicion> & Record<string, unknown> = {}) =>
    ({ n, a, c: 'x', g: 'y', liq: 'Alta', ...extra }) as unknown as Posicion;

  it('spreads each stored classification by its portions and sums lines into their section', () => {
    const r = estructuraPortafolio([
      pos('Fondo A', 60, {
        clasificacionTemplate: [
          { leafId: 'pub-rv-us-large', portion: 0.5 },
          { leafId: 'pub-rv-peru', portion: 0.5 },
        ],
      }),
      pos('Depósito', 30, { clasificacionTemplate: [{ leafId: 'cash-depositos-mm', portion: 1 }] }),
    ]);
    const bolsa = r.categorias.find((c) => c.numero === '04')!;
    expect(bolsa.peso_pct).toBe(60);
    expect(bolsa.subcategorias.find((s) => s.id === 'pub-rv-us-large')!.peso_pct).toBe(30);
    expect(bolsa.subcategorias.find((s) => s.id === 'pub-rv-peru')!.peso_pct).toBe(30);
    expect(r.categorias.find((c) => c.numero === '06')!.peso_pct).toBe(30);
    expect(r.categorias.find((c) => c.numero === '01')!.peso_pct).toBe(0);
    expect(r.sin_clasificar_pct).toBe(0);
  });

  it('puts what has no stored classification, or its unmapped share, in sin_clasificar_pct', () => {
    const r = estructuraPortafolio([
      pos('Sin clasificar', 20),
      pos('Parcial', 40, { clasificacionTemplate: [{ leafId: 'otros-cripto-btc', portion: 0.75 }], sinClasificar: ['x'] }),
    ]);
    expect(r.categorias.find((c) => c.numero === '05')!.peso_pct).toBe(30);
    expect(r.sin_clasificar_pct).toBe(30);
  });

  it('keeps a partial portfolio in its own figures and rescales one above 100%', () => {
    const parcial = estructuraPortafolio([pos('A', 50, { clasificacionTemplate: [{ leafId: 'otros-commodities-oro', portion: 1 }] })]);
    expect(parcial.categorias.find((c) => c.numero === '05')!.peso_pct).toBe(50);
    const sobre = estructuraPortafolio([
      pos('A', 150, { clasificacionTemplate: [{ leafId: 'otros-commodities-oro', portion: 1 }] }),
      pos('B', 50, { clasificacionTemplate: [{ leafId: 'cash-depositos-mm', portion: 1 }] }),
    ]);
    expect(sobre.categorias.find((c) => c.numero === '05')!.peso_pct).toBe(75);
    expect(sobre.categorias.find((c) => c.numero === '06')!.peso_pct).toBe(25);
  });

  it('is all zeros for an empty portfolio', () => {
    const r = estructuraPortafolio([]);
    expect(r.categorias.every((c) => c.peso_pct === 0 && c.subcategorias.every((s) => s.peso_pct === 0))).toBe(true);
    expect(r.sin_clasificar_pct).toBe(0);
  });
});
