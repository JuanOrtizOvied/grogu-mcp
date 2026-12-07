import { MANIFESTO_SECTION_KEYS, type ManifestoSections } from '../db/manifestos.js';
import type { InterviewTurn, PendingQuestion } from '../db/manifestoInterview.js';

// ---------------------------------------------------------------------------
// Hybrid interview transition (pure). Claude authors the question; this function
// enforces the gate: only ONE pending question at a time, and an answer must be
// recorded before a new question is registered. No I/O — fully unit-testable.
// ---------------------------------------------------------------------------

type Seccion = keyof ManifestoSections;

export interface InterviewSnapshot {
  answers: InterviewTurn[];
  pending: PendingQuestion | null;
}

export interface PasoInput {
  /** The person's answer to the currently pending question. */
  respuesta?: string;
  /** The next (adaptive) question Claude wants to ask. */
  siguientePregunta?: string;
  /** Section the next question feeds (one of the 5 canonical keys). */
  seccion?: string;
}

export interface PasoResult {
  ok: boolean;
  error?: string;
  /** State to persist (unchanged on error). */
  state: InterviewSnapshot;
  /** The question now awaiting an answer (what to ask), or null. */
  pending: PendingQuestion | null;
  cubiertas: Seccion[];
  faltantes: Seccion[];
  completo: boolean;
}

function isSeccion(s: unknown): s is Seccion {
  return typeof s === 'string' && (MANIFESTO_SECTION_KEYS as readonly string[]).includes(s);
}

/** Canonical sections that already have at least one answer. */
export function seccionesCubiertas(answers: InterviewTurn[]): Seccion[] {
  const set = new Set(answers.map((a) => a.seccion));
  return MANIFESTO_SECTION_KEYS.filter((k) => set.has(k));
}

/** Canonical sections still without any answer. */
export function seccionesFaltantes(answers: InterviewTurn[]): Seccion[] {
  const set = new Set(answers.map((a) => a.seccion));
  return MANIFESTO_SECTION_KEYS.filter((k) => !set.has(k));
}

function result(state: InterviewSnapshot, extra: Partial<PasoResult> = {}): PasoResult {
  const faltantes = seccionesFaltantes(state.answers);
  return {
    ok: true,
    state,
    pending: state.pending,
    cubiertas: seccionesCubiertas(state.answers),
    faltantes,
    completo: faltantes.length === 0,
    ...extra,
  };
}

/**
 * Apply one interview turn. Records the answer to the pending question (if any),
 * then registers the next question — rejecting a new question while one is still
 * pending unanswered (the gate). Returns the new state plus coverage info.
 */
export function pasoEntrevista(current: InterviewSnapshot, input: PasoInput): PasoResult {
  let answers = current.answers;
  let pending = current.pending;

  const respuesta = input.respuesta?.trim();
  const siguiente = input.siguientePregunta?.trim();

  // 1) Record an answer to the pending question.
  if (respuesta) {
    if (!pending) {
      return result(current, { ok: false, error: 'No hay una pregunta pendiente que responder.' });
    }
    answers = [...answers, { seccion: pending.seccion, pregunta: pending.pregunta, respuesta }];
    pending = null;
  }

  // 2) Register the next (adaptive) question — gated to one pending at a time.
  if (siguiente) {
    if (pending) {
      return result(current, {
        ok: false,
        error: 'Ya hay una pregunta pendiente; registrá su respuesta antes de hacer otra.',
      });
    }
    if (!isSeccion(input.seccion)) {
      return result(current, { ok: false, error: 'Falta la sección válida de la pregunta (una de las 5).' });
    }
    pending = { seccion: input.seccion, pregunta: siguiente };
  }

  return result({ answers, pending });
}
