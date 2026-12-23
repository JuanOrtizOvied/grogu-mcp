import { describe, it, expect } from 'vitest';
import { esPreguntaDeAsesoria } from './canonConsulta.js';

describe('esPreguntaDeAsesoria', () => {
  it.each([
    '¿Debo invertir en Edifica?',
    'debería vender mis acciones',
    '¿Cuánto debería poner en bonos?',
    '¿Me conviene comprar un departamento?',
    '¿Qué fondo me recomiendas?',
    'recomiéndame un ETF',
    '¿Vendo mis acciones ahora?',
    'Hola, ¿compro dólares?',
    '¿En qué invierto 10 mil dólares?',
    '¿Qué acciones compro?',
    '¿Dónde puedo invertir?',
    '¿Es buen momento para comprar bitcoin?',
    '¿Vale la pena invertir en Edifica?',
    '¿Cuál es el mejor fondo?',
    '¿Edifica es una buena inversión?',
    'invertir en Edifica',
    'Tengo $50,000, ¿qué hago?',
    'tengo S/ 20 000 ahorrados',
    'qué hago con 30k USD',
    '¿Conviene invertir en Edifica?',
    '¿Sería bueno invertir en Core?',
    '¿Es recomendable comprar oro?',
    '¿Qué hago con mis ahorros?',
  ])('detects "%s"', (q) => {
    expect(esPreguntaDeAsesoria(q)).toBe(true);
  });

  it.each([
    'asset allocation',
    '¿Conviene cronometrar el mercado?',
    '¿Conviene comprar o alquilar?',
    '¿Por qué debería mantener liquidez?',
    '¿Qué impuestos pago si vendo un departamento?',
    '¿Qué es una buena inversión?',
    '¿Qué piensa Sabbi de Edifica?',
    'fondo Core: estructura y riesgos',
    'estrategia core satélite',
    'impuesto sobre una ganancia de 10 000 soles',
    'dólar o soles',
    '¿Es bueno mantener un fondo de emergencia?',
    '¿Cuánto debo tener en liquidez?',
    'riesgos de invertir en inmuebles',
    '¿Qué riesgos tiene invertir en Edifica?',
    '¿cómo reaccionar a una caída del mercado?',
    'errores al vender en una crisis',
  ])('lets the educational question "%s" through', (q) => {
    expect(esPreguntaDeAsesoria(q)).toBe(false);
  });
});
