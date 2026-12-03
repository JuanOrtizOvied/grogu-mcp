import type { ManifestoSections } from '../db/manifestos.js';

// ---------------------------------------------------------------------------
// Guided manifesto interview script.
// A fixed, ordered list of open questions grouped by the 5 canonical sections.
// The server hands them out ONE at a time (gated by the interview cursor), so
// the person is never asked several sections at once.
// ---------------------------------------------------------------------------

export interface GuiaQuestion {
  /** Stable id (persisted with each answer). */
  id: string;
  /** Canonical section this question feeds. */
  seccion: keyof ManifestoSections;
  /** The open question, in conversational tone. */
  texto: string;
}

export const MANIFIESTO_GUIA: readonly GuiaQuestion[] = Object.freeze([
  {
    id: 'filosofia',
    seccion: 'filosofia',
    texto:
      'Para empezar: si tuvieras que resumir tu filosofía de inversión en una sola frase, ¿cuál sería?',
  },
  {
    id: 'digo_vs_tengo',
    seccion: 'digo_vs_tengo',
    texto:
      '¿Cómo describirías el portafolio que crees tener —su estrategia, en qué se apoya? Después lo contrastamos con lo que muestran tus cifras reales.',
  },
  {
    id: 'me_formo_experiencia',
    seccion: 'me_formo',
    texto:
      '¿Hubo alguna experiencia que te marcara como inversionista? Una crisis, una pérdida, un acierto grande, o algo que viste en tu familia o en un negocio.',
  },
  {
    id: 'me_formo_influencia',
    seccion: 'me_formo',
    texto:
      '¿Quién influyó en tu forma de pensar sobre el dinero? Puede ser una persona, un mentor, un autor o una escuela de pensamiento.',
  },
  {
    id: 'principios_reglas',
    seccion: 'principios',
    texto:
      '¿Qué reglas sigues hoy, aunque no estén escritas? Por ejemplo: "no invierto en lo que no entiendo", "siempre co-invierto con gente que conozco" o "mantengo X meses de liquidez".',
  },
  {
    id: 'principios_limites',
    seccion: 'principios',
    texto:
      '¿Hay algo que nunca harías? ¿Y alguna regla nueva que te gustaría adoptar viendo tus concentraciones —un tope por país, por activo ilíquido o por una sola oportunidad?',
  },
  {
    id: 'puntos_ciegos_preocupa',
    seccion: 'puntos_ciegos',
    texto:
      '¿Qué te quita el sueño del portafolio, o qué escenario te preocuparía? Una crisis local, necesitar liquidez de golpe, la sucesión…',
  },
  {
    id: 'puntos_ciegos_abiertas',
    seccion: 'puntos_ciegos',
    texto: '¿Qué preguntas sobre tu estrategia todavía no tienes resueltas?',
  },
]);

/** Total number of questions in the script. */
export function totalPreguntas(): number {
  return MANIFIESTO_GUIA.length;
}

/** The question at a given cursor (0-based), or null when the interview is complete. */
export function preguntaEn(cursor: number): GuiaQuestion | null {
  if (!Number.isInteger(cursor) || cursor < 0) return null;
  return MANIFIESTO_GUIA[cursor] ?? null;
}
