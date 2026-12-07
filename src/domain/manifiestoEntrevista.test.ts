import { describe, it, expect } from 'vitest';
import { pasoEntrevista, seccionesCubiertas, seccionesFaltantes } from './manifiestoEntrevista.js';
import type { InterviewTurn, PendingQuestion } from '../db/manifestoInterview.js';
import { MANIFESTO_SECTION_KEYS } from '../db/manifestos.js';

const EMPTY = { answers: [] as InterviewTurn[], pending: null as PendingQuestion | null };

describe('coverage helpers', () => {
  it('reports covered and missing sections', () => {
    const answers: InterviewTurn[] = [{ seccion: 'filosofia', pregunta: 'q', respuesta: 'r' }];
    expect(seccionesCubiertas(answers)).toEqual(['filosofia']);
    expect(seccionesFaltantes(answers)).toEqual(
      MANIFESTO_SECTION_KEYS.filter((k) => k !== 'filosofia'),
    );
  });
});

describe('pasoEntrevista', () => {
  it('registers the first (adaptive) question as pending', () => {
    const r = pasoEntrevista(EMPTY, { siguientePregunta: '¿Tu filosofía?', seccion: 'filosofia' });
    expect(r.ok).toBe(true);
    expect(r.pending).toEqual({ seccion: 'filosofia', pregunta: '¿Tu filosofía?' });
    expect(r.state.answers).toHaveLength(0);
    expect(r.completo).toBe(false);
    expect(r.faltantes).toEqual(MANIFESTO_SECTION_KEYS);
  });

  it('records the answer to the pending question and clears pending', () => {
    const state = { answers: [], pending: { seccion: 'filosofia', pregunta: '¿Tu filosofía?' } as PendingQuestion };
    const r = pasoEntrevista(state, { respuesta: 'Preservar capital.' });
    expect(r.ok).toBe(true);
    expect(r.state.answers).toEqual([{ seccion: 'filosofia', pregunta: '¿Tu filosofía?', respuesta: 'Preservar capital.' }]);
    expect(r.state.pending).toBeNull();
    expect(r.cubiertas).toEqual(['filosofia']);
  });

  it('in one turn: records the answer AND sets the next question', () => {
    const state = { answers: [], pending: { seccion: 'filosofia', pregunta: 'q1' } as PendingQuestion };
    const r = pasoEntrevista(state, { respuesta: 'r1', siguientePregunta: 'q2', seccion: 'me_formo' });
    expect(r.ok).toBe(true);
    expect(r.state.answers).toHaveLength(1);
    expect(r.pending).toEqual({ seccion: 'me_formo', pregunta: 'q2' });
  });

  it('GATES a second question while one is pending and unanswered', () => {
    const state = { answers: [], pending: { seccion: 'filosofia', pregunta: 'q1' } as PendingQuestion };
    const r = pasoEntrevista(state, { siguientePregunta: 'q2', seccion: 'me_formo' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/pendiente/i);
    // state is unchanged
    expect(r.state.pending).toEqual({ seccion: 'filosofia', pregunta: 'q1' });
    expect(r.state.answers).toHaveLength(0);
  });

  it('rejects an answer when there is no pending question', () => {
    const r = pasoEntrevista(EMPTY, { respuesta: 'suelta' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/no hay/i);
  });

  it('rejects a question with an invalid section', () => {
    const r = pasoEntrevista(EMPTY, { siguientePregunta: 'q', seccion: 'inventada' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/secci/i);
  });

  it('reports completo once all five sections have an answer', () => {
    const answers: InterviewTurn[] = MANIFESTO_SECTION_KEYS.map((k) => ({
      seccion: k,
      pregunta: `q-${k}`,
      respuesta: `r-${k}`,
    }));
    const r = pasoEntrevista({ answers, pending: null }, {});
    expect(r.completo).toBe(true);
    expect(r.faltantes).toEqual([]);
  });

  it('is a no-op that echoes current state when given no input', () => {
    const state = { answers: [{ seccion: 'filosofia', pregunta: 'q', respuesta: 'r' }] as InterviewTurn[], pending: null };
    const r = pasoEntrevista(state, {});
    expect(r.ok).toBe(true);
    expect(r.state).toEqual(state);
  });
});
