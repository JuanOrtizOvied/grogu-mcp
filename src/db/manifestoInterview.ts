import type { QueryExecutor } from './pool.js';
import type { ManifestoSections } from './manifestos.js';

// ---------------------------------------------------------------------------
// Manifesto interview state (hybrid: adaptive questions + server gate).
// Claude AUTHORS each question (adapted to the person), but the server gates the
// cadence: there can be only ONE pending question at a time, so the next question
// cannot be registered until the previous one is answered. The question text is
// Claude's; the order/one-at-a-time rule is the server's.
// ---------------------------------------------------------------------------

/** A completed interview turn: the question asked and the person's answer. */
export interface InterviewTurn {
  seccion: keyof ManifestoSections;
  pregunta: string;
  respuesta: string;
}

/** A question that has been asked and is awaiting an answer. */
export interface PendingQuestion {
  seccion: keyof ManifestoSections;
  pregunta: string;
}

/** The persisted interview progress for a user. */
export interface InterviewState {
  answers: InterviewTurn[];
  pending: PendingQuestion | null;
  updatedAt: string;
}

const SELECT_SQL = `SELECT answers, pending, updated_at FROM manifesto_interview
WHERE user_id = $1 AND name = $2`;

// Upsert the whole state. `cursor` (legacy column, NOT NULL) is kept in sync with
// the answers count so we never violate the constraint, though it is unused now.
const SAVE_SQL = `INSERT INTO manifesto_interview (user_id, name, answers, pending, cursor)
VALUES ($1, $2, $3::jsonb, $4::jsonb, jsonb_array_length($3::jsonb))
ON CONFLICT (user_id, name) DO UPDATE
  SET answers = EXCLUDED.answers,
      pending = EXCLUDED.pending,
      cursor  = jsonb_array_length(EXCLUDED.answers),
      updated_at = now()
RETURNING answers, pending, updated_at`;

const DELETE_SQL = `DELETE FROM manifesto_interview WHERE user_id = $1 AND name = $2`;

function parseJson(raw: unknown): unknown {
  if (raw == null) return null;
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

/** jsonb array of turns; tolerant of legacy rows that used `questionId` and no `pregunta`. */
function parseAnswers(raw: unknown): InterviewTurn[] {
  const arr = parseJson(raw);
  if (!Array.isArray(arr)) return [];
  return arr.map((a) => {
    const o = (a ?? {}) as Record<string, unknown>;
    return {
      seccion: o.seccion as keyof ManifestoSections,
      pregunta: typeof o.pregunta === 'string' ? o.pregunta : '',
      respuesta: typeof o.respuesta === 'string' ? o.respuesta : '',
    };
  });
}

function parsePending(raw: unknown): PendingQuestion | null {
  const o = parseJson(raw) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || typeof o.pregunta !== 'string') return null;
  return { seccion: o.seccion as keyof ManifestoSections, pregunta: o.pregunta };
}

function mapState(row: Record<string, unknown>): InterviewState {
  return {
    answers: parseAnswers(row.answers),
    pending: parsePending(row.pending),
    updatedAt: row.updated_at as string,
  };
}

/** Read the user's interview progress, or null when none exists. */
export async function getInterview(
  exec: QueryExecutor,
  userId: string,
  name = 'default',
): Promise<InterviewState | null> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(SELECT_SQL, [userId, name]);
  if (rows.length === 0) return null;
  return mapState(rows[0]);
}

/** Upsert the whole interview state (answers + pending) and return it. */
export async function saveInterview(
  exec: QueryExecutor,
  userId: string,
  state: { answers: InterviewTurn[]; pending: PendingQuestion | null },
  name = 'default',
): Promise<InterviewState> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const pending = state.pending === null ? null : JSON.stringify(state.pending);
  const { rows } = await exec(SAVE_SQL, [userId, name, JSON.stringify(state.answers), pending]);
  return mapState(rows[0]);
}

/** Clear the interview (e.g. after the manifesto is saved). */
export async function resetInterview(exec: QueryExecutor, userId: string, name = 'default'): Promise<void> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  await exec(DELETE_SQL, [userId, name]);
}
