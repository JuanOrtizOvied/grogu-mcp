import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { loadPanelHtml } from './panel.js';

/**
 * Runs the real panel script against a minimal DOM stand-in, so the figures the
 * person reads are tested, not just the presence of strings in the HTML.
 */
function abrirPanel(posiciones: Array<Record<string, unknown>>, proporciones = false) {
  const elementos = new Map<string, any>();
  const elemento = (): any => {
    const hijos: any[] = [];
    const propio: Record<string, any> = {
      textContent: '', value: '', style: {}, dataset: {}, hijos, options: {},
      classList: { add() {}, remove() {}, contains: () => false },
      appendChild: (h: any) => (hijos.push(h), h),
      insertBefore: (h: any) => h,
      setAttribute() {}, focus() {},
      addEventListener: (tipo: string, fn: () => void) => { if (tipo === 'click') propio.click = fn; },
      querySelector: () => elemento(),
    };
    // Assigning innerHTML clears the children, as in a browser.
    return new Proxy(propio, {
      set(t, k, v) {
        if (k === 'innerHTML') hijos.length = 0;
        t[k as string] = v;
        return true;
      },
    });
  };
  const vistas = ['global', 'temas', 'activos', 'custodios', 'comisiones'].map((view) => Object.assign(elemento(), { dataset: { view } }));
  const document = {
    getElementById: (id: string) => elementos.get(id) ?? elementos.set(id, elemento()).get(id),
    createElement: elemento,
    querySelectorAll: (sel: string) => (sel.includes('.s-chip') ? vistas : []),
    addEventListener() {},
    body: elemento(),
    activeElement: null,
  };
  const Chart = Object.assign(function () {}, { getChart: () => undefined });
  const window: Record<string, unknown> = { __SABBI_POSICIONES__: posiciones, Chart };
  if (proporciones) window.__SABBI_PROPORCIONES__ = true;

  const html = loadPanelHtml();
  const bloque = html.slice(html.indexOf('<!--SABBI-APP-START-->'), html.indexOf('<!--SABBI-APP-END-->'));
  const codigo = bloque.slice(bloque.indexOf('<script>') + 8, bloque.lastIndexOf('</script>'));
  vm.runInNewContext(codigo, { window, document, Chart, SabbiCharts: { make() {} }, console, Math, setTimeout });

  const textos = (el: any): string => [el.textContent, ...el.hijos.map(textos)].filter(Boolean).join(' | ');
  return {
    texto: (id: string) => textos(document.getElementById(id)),
    ver: (view: string) => vistas.find((v) => v.dataset.view === view)!.click(),
  };
}

const pos = (over: Record<string, unknown>) => ({
  id: 'p01', n: 'A', c: 'Fondos', a: 1, g: 'Perú', liq: 'Alta', mk: null, t: null, ret: null,
  ter: 0.01, cus: 0, cust: 'X', min: null, lock: 0, cod: '', d: '', ...over,
});

describe('panel figures', () => {
  it('computes the cost over positions with data and says how many lack it', () => {
    const p = abrirPanel([pos({}), pos({ id: 'p02', n: 'B', ter: null })]);
    expect(p.texto('k-cost')).toMatch(/^1[.,]00%$/);
    expect(p.texto('k-cost-n')).toBe('1 posición sin dato de costos');
  });

  it('never shows a missing fee as 0', () => {
    const p = abrirPanel([pos({ ter: null, cus: null, lock: null })]);
    expect(p.texto('k-cost')).toBe('Sin dato');
    expect(p.texto('insight')).not.toMatch(/USD 0/);
  });

  it('says nothing extra when every cost is known', () => {
    expect(abrirPanel([pos({})]).texto('k-cost-n')).toBe('');
  });

  it('leaves unknown liquidity out of the horizon average', () => {
    const p = abrirPanel([pos({}), pos({ id: 'p02', n: 'B', a: 9, liq: 'Sin dato' })]);
    expect(p.texto('k-liq')).toBe('Corto plazo');
    expect(abrirPanel([pos({ liq: 'Sin dato' })]).texto('k-liq')).toBe('Sin dato');
  });

  it('shows a partial portfolio over the whole: 60 and 30 stay 60% and 30%', () => {
    const p = abrirPanel([pos({ a: 60, liq: 'Baja' }), pos({ id: 'p02', n: 'B', c: 'Caja', a: 30, liq: 'Baja' })], true);
    expect(p.texto('k-total')).toMatch(/^90/);
    expect(p.texto('insight')).toMatch(/Fondos, con 60[.,]0%/);
    expect(p.texto('k-liq')).toBe('Largo plazo'); // averaged over what was shared
  });
});

describe('fees and custody views', () => {
  const POS = [pos({ a: 1 }), pos({ id: 'p02', n: 'B', a: 1, ter: null, cus: null, cust: 'Y' })];

  it('totals only what is known and labels the rest', () => {
    const p = abrirPanel(POS);
    p.ver('comisiones');
    expect(p.texto('cm-ter')).toMatch(/^10[.,]000[.,]00$/);
    expect(p.texto('cm-tot-pct')).toContain('1 posición sin dato de costos');
    expect(p.texto('cm-body')).toMatch(/B \| Fondos \| Y .*Sin dato \| Sin dato \| Sin dato/);
    p.ver('custodios');
    expect(p.texto('cust-body')).toMatch(/Y .*Sin dato/);
  });

  it('works in weights mode without any USD figure', () => {
    const p = abrirPanel(POS.map((x) => ({ ...x, a: 40, cust: 'Credicorp Capital SAB' })), true);
    for (const v of ['temas', 'activos', 'custodios', 'comisiones']) p.ver(v);
    expect(p.texto('cm-tot')).toBe('no disponible');
    expect(p.texto('cust-list')).not.toContain('USD');
  });
});

describe('panel source', () => {
  it('has a readable label for missing data in tables and in the asset sheet', () => {
    const html = loadPanelHtml();
    expect(html).toContain('p.lock == null ? "Sin dato"');
    expect(html).not.toMatch(/fp\(p\.(ter|cus), 2\)/);
    expect(html).not.toContain('" · USD " + fma(');
  });
});
