import { describe, it, expect } from 'vitest';
import { conEstado, PREGUNTAS_ABIERTAS } from './canonEstado.js';

describe('conEstado', () => {
  it.each([
    ['CONSENSO', 'Visión compartida: texto'],
    ['CONSENSO_CONDICIONADO', 'Visión compartida solo bajo ciertas condiciones: texto'],
    ['TESIS_SABBI', 'Tesis propia de Sabbi, no consenso: texto'],
    ['CASA_PRODUCTO', 'Tema en el que Sabbi tiene un interés propio, no es una recomendación: texto'],
    ['ABIERTA', 'Tema abierto, sin posición cerrada de Sabbi. En discusión: texto'],
  ])('starts a %s ficha with its status in plain words', (estado, esperado) => {
    expect(conEstado('X-001', estado, 'texto')).toBe(esperado);
  });

  it('presents each open ficha as a question, keeping its text as something under discussion', () => {
    expect(Object.keys(PREGUNTAS_ABIERTAS).sort()).toEqual([
      'AA-010', 'COS-009', 'FX-004', 'LIQ-001', 'LIQ-002', 'PRI-003', 'RIE-001', 'RIE-003', 'RIE-005',
    ]);
    for (const [id, pregunta] of Object.entries(PREGUNTAS_ABIERTAS)) {
      expect(pregunta).toMatch(/^¿.+\?$/);
      expect(conEstado(id, 'ABIERTA', 'texto')).toBe(
        `Tema abierto, sin posición cerrada de Sabbi. ${pregunta} En discusión: texto`,
      );
    }
  });

  it('does not ask the question once the ficha is no longer open', () => {
    expect(conEstado('PRI-003', 'CONSENSO', 'texto')).toBe('Visión compartida: texto');
  });

  it.each(['[TESIS SABBI] El riesgo', 'Postura de la casa: El riesgo'])('replaces the manual prefix in "%s"', (t) => {
    expect(conEstado('RIE-010', 'TESIS_SABBI', t)).toBe('Tesis propia de Sabbi, no consenso: El riesgo');
  });

  it('leaves the text alone when it is empty or the status is unknown', () => {
    expect(conEstado('X', 'CONSENSO', null)).toBe('');
    expect(conEstado('X', 'OTRO', 'texto')).toBe('texto');
  });
});
