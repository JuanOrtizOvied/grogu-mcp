import type { Posicion } from '../domain/portfolio.js';

/** Small POS-shaped sample used to exercise the injected-data path in the preview. */
export const SAMPLE_POSICIONES: Posicion[] = [
  {
    id: 's1', n: 'ETF S&P 500', c: 'Renta variable', mk: 'Developed Markets', t: 'EEUU',
    a: 500, g: 'EEUU', liq: 'Baja', ret: null, ter: 0.0025, cus: 0.0118,
    cust: 'Credicorp Capital SAB', min: null, lock: 0, cod: '', d: 'Exposición amplia al mercado de EEUU.',
  },
  {
    id: 's2', n: 'Bonos soberanos de Perú', c: 'Renta fija', mk: 'Emerging Markets', t: 'Soberanos',
    a: 300, g: 'Perú', liq: 'Media', ret: [0.062, 0.068], ter: 0, cus: 0.0118,
    cust: 'Credicorp Capital SAB', min: 300, lock: 0, cod: '', d: 'Deuda del Estado peruano con grado de inversión.',
  },
  {
    id: 's3', n: 'Fondo de liquidez USD', c: 'Efectivo', t: null,
    a: 200, g: 'Perú', liq: 'Alta', ret: [0.04, 0.043], ter: 0.00472, cus: 0,
    cust: 'Sura', min: 5000, lock: 0, cod: '', d: 'Colchón de liquidez de corto plazo.',
  },
];
