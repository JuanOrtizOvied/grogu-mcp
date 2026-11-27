import type { PortfolioInput } from '../domain/portfolio.js';

/** Named sample portfolios used only by the local design preview. */
export interface SamplePortfolio {
  nombre: string;
  input: PortfolioInput;
}

export const SAMPLE_PORTFOLIOS: SamplePortfolio[] = [
  {
    nombre: 'Balanceado',
    input: {
      titulo: 'Portafolio balanceado',
      moneda: 'USD',
      posiciones: [
        { etiqueta: 'AAPL', categoria: 'Acciones', monto: 3000 },
        { etiqueta: 'MSFT', categoria: 'Acciones', monto: 2000 },
        { etiqueta: 'Bono del Tesoro 10Y', categoria: 'Renta fija', monto: 2500 },
        { etiqueta: 'Efectivo', categoria: 'Liquidez', monto: 1500 },
        { etiqueta: 'BTC', categoria: 'Cripto', monto: 1000 },
      ],
    },
  },
  {
    nombre: 'Concentrado (1 posición)',
    input: {
      titulo: 'Portafolio concentrado',
      moneda: 'USD',
      posiciones: [{ etiqueta: 'NVDA', categoria: 'Acciones', monto: 10000 }],
    },
  },
  {
    nombre: 'Diversificado (muchas categorías)',
    input: {
      titulo: 'Portafolio diversificado',
      moneda: 'EUR',
      posiciones: [
        { etiqueta: 'ETF S&P 500', categoria: 'Acciones', monto: 4200 },
        { etiqueta: 'ETF Emergentes', categoria: 'Acciones', monto: 1800 },
        { etiqueta: 'Bono corporativo', categoria: 'Renta fija', monto: 2600 },
        { etiqueta: 'Bono soberano', categoria: 'Renta fija', monto: 1400 },
        { etiqueta: 'Fondo inmobiliario', categoria: 'Inmuebles', monto: 2200 },
        { etiqueta: 'Oro', categoria: 'Materias primas', monto: 1600 },
        { etiqueta: 'ETH', categoria: 'Cripto', monto: 900 },
        { etiqueta: 'BTC', categoria: 'Cripto', monto: 1100 },
        { etiqueta: 'Cuenta remunerada', categoria: 'Liquidez', monto: 700 },
      ],
    },
  },
];
