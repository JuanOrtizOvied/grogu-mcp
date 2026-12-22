import { describe, it, expect } from 'vitest';
import {
  TEMAS,
  TEMA_IDS,
  planTurno,
  vistaConversacion,
  turnosVigentes,
  type Conversacion,
  type Turno,
} from './manifiestoConversacion.js';

const turno = (over: Partial<Turno> & { id: string }): Turno => ({
  pregunta: `¿Pregunta ${over.id}?`,
  respuesta: `Respuesta ${over.id}`,
  temas: [],
  estado: 'respondida',
  reemplazaA: null,
  createdAt: 't',
  ...over,
});
const vacia: Conversacion = { turnos: [], temas: [] };
const pendiente = turno({ id: '9', pregunta: '¿Qué te llevó a los inmuebles?', respuesta: null, estado: 'pendiente' });

describe('TEMAS', () => {
  it('covers the 7 topics and every manifesto section', () => {
    expect(TEMA_IDS).toEqual([
      'origen_trayectoria',
      'proposito_horizonte',
      'logica_portafolio',
      'liquidez_limites',
      'riesgo',
      'errores_aprendizajes',
      'forma_decidir',
    ]);
    expect(new Set(TEMAS.flatMap((t) => t.secciones)).size).toBe(5);
  });

  it('never reveals an internal evaluation', () => {
    expect(JSON.stringify(TEMAS)).not.toMatch(/score|puntaj|r[uú]brica|sofistic|evalu/i);
  });
});

describe('planTurno', () => {
  it('registers the first question', () => {
    const p = planTurno(vacia, { siguientePregunta: ' ¿Cómo empezaste? ' });
    expect(p).toMatchObject({ ok: true, plan: { nuevaPregunta: '¿Cómo empezaste?' } });
  });

  it('answers the pending question and registers the next one', () => {
    const p = planTurno(
      { turnos: [pendiente], temas: [] },
      { respuesta: 'Mi familia', temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'x' }], siguientePregunta: '¿Y luego?' },
    );
    expect(p).toEqual({
      ok: true,
      plan: {
        responder: { id: '9', respuesta: 'Mi familia', temas: ['riesgo'] },
        temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'x', falta: null }],
        nuevaPregunta: '¿Y luego?',
      },
    });
  });

  it('rejects a new question while one is still unanswered', () => {
    const p = planTurno({ turnos: [pendiente], temas: [] }, { siguientePregunta: '¿Otra?' });
    expect(p.ok).toBe(false);
  });

  it('can omit the pending question and move on', () => {
    const p = planTurno({ turnos: [pendiente], temas: [] }, { omitir: true, siguientePregunta: '¿Otra?' });
    expect(p).toMatchObject({ ok: true, plan: { omitir: '9', nuevaPregunta: '¿Otra?' } });
    expect(planTurno(vacia, { omitir: true }).ok).toBe(false);
    expect(planTurno({ turnos: [pendiente], temas: [] }, { omitir: true, respuesta: 'x' }).ok).toBe(false);
  });

  it('stores something volunteered when nothing is pending', () => {
    const p = planTurno(vacia, { respuesta: 'Nunca uso deuda' });
    expect(p).toMatchObject({ ok: true, plan: { insertar: { pregunta: null, respuesta: 'Nunca uso deuda', reemplazaA: null } } });
  });

  it('does not duplicate a client retry of the last answer', () => {
    const p = planTurno({ turnos: [turno({ id: '1', respuesta: 'Nunca uso deuda' })], temas: [] }, { respuesta: 'Nunca uso deuda' });
    expect(p.ok).toBe(true);
    expect(p.ok && p.plan.insertar).toBeUndefined();
  });

  it('corrects a current answer by adding a turn that points to it, keeping question and topics', () => {
    const c = { turnos: [turno({ id: '1', temas: ['riesgo'] }), pendiente], temas: [] };
    const p = planTurno(c, { respuesta: 'Vendí la mitad', corrigeRespuestaId: '1' });
    expect(p).toMatchObject({
      ok: true,
      plan: { insertar: { pregunta: '¿Pregunta 1?', respuesta: 'Vendí la mitad', temas: ['riesgo'], reemplazaA: '1' } },
    });
    expect(p.ok && p.plan.responder).toBeUndefined(); // the pending question stays open
  });

  it('recognizes a retry even when a correction was stored after that answer, and says so', () => {
    const actual = {
      turnos: [turno({ id: '1' }), turno({ id: '2' }), turno({ id: '3', respuesta: 'nueva', reemplazaA: '1' })],
      temas: [],
    };
    expect(planTurno(actual, { respuesta: 'Respuesta 2' })).toEqual({ ok: true, plan: { temas: [], yaGuardada: true } });
  });

  it('treats a retried correction as already stored', () => {
    const actual = { turnos: [turno({ id: '1' }), turno({ id: '3', respuesta: 'nueva', reemplazaA: '1' })], temas: [] };
    expect(planTurno(actual, { respuesta: 'nueva', corrigeRespuestaId: '1' })).toEqual({
      ok: true,
      plan: { temas: [], yaGuardada: true },
    });
  });

  it('refuses to correct an unknown or already corrected answer', () => {
    const c = { turnos: [turno({ id: '1' }), turno({ id: '2', reemplazaA: '1' })], temas: [] };
    expect(planTurno(c, { respuesta: 'x', corrigeRespuestaId: '1' }).ok).toBe(false);
    expect(planTurno(c, { respuesta: 'x', corrigeRespuestaId: '77' }).ok).toBe(false);
    expect(planTurno(c, { corrigeRespuestaId: '2' }).ok).toBe(false);
  });

  it('rejects a repeated question regardless of case, accents and punctuation, unless asked to revisit it', () => {
    const c = { turnos: [turno({ id: '1', pregunta: '¿Cómo reaccionaste?' })], temas: [] };
    expect(planTurno(c, { siguientePregunta: 'como  reaccionaste' }).ok).toBe(false);
    expect(planTurno(c, { siguientePregunta: 'como reaccionaste', repreguntar: true }).ok).toBe(true);
  });

  it('redacts amounts everywhere before anything is stored', () => {
    const p = planTurno(vacia, {
      respuesta: 'perdí 200 mil dólares',
      temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'perdió 200 mil dólares', falta: 'si repuso 50k' }],
      siguientePregunta: '¿Y con esos 200 mil dólares?',
    });
    expect(JSON.stringify(p)).not.toMatch(/200|50k/);
  });

  it('skips topic updates that change nothing', () => {
    const c: Conversacion = {
      turnos: [],
      temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'x', falta: null, version: 1 }],
    };
    const p = planTurno(c, { temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'x' }] });
    expect(p.ok && p.plan.temas).toEqual([]);
  });
});

describe('turnosVigentes', () => {
  it('hides superseded answers but keeps the correction', () => {
    const ids = turnosVigentes([turno({ id: '1' }), turno({ id: '2', reemplazaA: '1' })]).map((t) => t.id);
    expect(ids).toEqual(['2']);
  });
});

describe('vistaConversacion', () => {
  it('reports every topic, touched or not, and the pending question', () => {
    const v = vistaConversacion({ turnos: [pendiente], temas: [{ tema: 'riesgo', estado: 'cubierto', resumen: 'r', falta: null, version: 2 }] }, null);
    expect(v.temas).toHaveLength(7);
    expect(v.temas.find((t) => t.tema === 'riesgo')?.estado).toBe('cubierto');
    expect(v.temas.find((t) => t.tema === 'forma_decidir')?.estado).toBe('sin_tocar');
    expect(v.pendiente).toEqual({ id: '9', pregunta: '¿Qué te llevó a los inmuebles?' });
  });

  it('hints that a draft is possible from 4 touched topics, excluding declined ones', () => {
    const t = (tema: (typeof TEMA_IDS)[number], estado: 'parcial' | 'prefiere_no_hablar' = 'parcial') => ({
      tema, estado, resumen: 'x', falta: null, version: 1,
    });
    const three = [t('riesgo'), t('forma_decidir'), t('liquidez_limites')];
    expect(vistaConversacion({ turnos: [], temas: [...three, t('logica_portafolio', 'prefiere_no_hablar')] }, null).listo_para_borrador).toBe(false);
    expect(vistaConversacion({ turnos: [], temas: [...three, t('logica_portafolio')] }, null).listo_para_borrador).toBe(true);
  });

  it('lists every question but only the latest 40 answers', () => {
    const turnos = Array.from({ length: 45 }, (_, i) => turno({ id: String(i + 1) }));
    const v = vistaConversacion({ turnos, temas: [] }, null);
    expect(v.preguntas_hechas).toHaveLength(45);
    expect(v.respuestas).toHaveLength(40);
    expect(v.respuestas[0].id).toBe('6');
  });

  it('guides to refine, not to interview, once a manifesto exists', () => {
    expect(vistaConversacion(vacia, 3).siguiente_paso).toMatch(/versión 3/);
    expect(vistaConversacion(vacia, null).siguiente_paso).not.toMatch(/versión/);
  });
});

describe('optional portfolio', () => {
  const estado = (c: Conversacion, p?: { existe: boolean; completo: boolean | null; nuevo: boolean }, v: number | null = null) =>
    vistaConversacion(c, v, p);
  const dijo = (eleccionPortafolio: 'mas_adelante' | 'prefiere_no_compartir'): Conversacion => ({ ...vacia, eleccionPortafolio });
  const guardado = { existe: true, completo: null, nuevo: false };

  it('invites once before starting, saying it is optional', () => {
    const v = estado(vacia);
    expect(v.portafolio).toBe('sin_invitar');
    expect(v.siguiente_paso).toMatch(/invita/i);
    expect(v.siguiente_paso).toMatch(/opcional/i);
  });

  it('after "later" goes on, and only brings it up when the talk reaches how they invest', () => {
    const v = estado(dijo('mas_adelante'));
    expect(v.portafolio).toBe('mas_adelante');
    expect(v.siguiente_paso).toMatch(/si la charla llega a cómo invierte/i);
  });

  it('after "prefer not to" never mentions it again, not even after a saved version', () => {
    for (const version of [null, 2]) {
      const v = estado(dijo('prefiere_no_compartir'), undefined, version);
      expect(v.portafolio).toBe('prefiere_no_compartir');
      expect(v.siguiente_paso).not.toMatch(/portafolio/i);
    }
  });

  it('a saved portfolio wins over an earlier choice and reports its scope', () => {
    expect(estado(dijo('mas_adelante'), guardado).portafolio).toBe('sin_confirmar');
    expect(estado(vacia, { ...guardado, completo: true }).portafolio).toBe('completo');
    expect(estado(vacia, { ...guardado, completo: false }).portafolio).toBe('parcial');
    expect(estado(vacia, guardado).siguiente_paso).not.toMatch(/invita/i);
  });

  it('a portfolio newer than the manifesto leads to refining only what it confirms or contradicts', () => {
    const v = estado(vacia, { ...guardado, nuevo: true }, 1);
    expect(v.siguiente_paso).toMatch(/confirma o contradice/i);
    expect(v.siguiente_paso).toContain('digo_vs_tengo');
  });

  it('still asks a pending question first', () => {
    expect(estado({ turnos: [pendiente], temas: [] }).siguiente_paso).toContain(pendiente.pregunta!);
  });

  it('records a choice on its own and skips one that is already in force', () => {
    expect(planTurno(vacia, { portafolio: 'mas_adelante' })).toEqual({ ok: true, plan: { temas: [], portafolio: 'mas_adelante' } });
    expect(planTurno(dijo('mas_adelante'), { portafolio: 'mas_adelante' })).toEqual({ ok: true, plan: { temas: [] } });
  });
});
