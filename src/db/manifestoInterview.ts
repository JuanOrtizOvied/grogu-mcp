import type { QueryExecutor } from './pool.js';
import type { ManifestoSections } from './manifestos.js';

// ---------------------------------------------------------------------------
// Manifesto interview state (tool-driven, one question at a time).
// The guided manifesto asks ONE question per turn. To make that a hard rule
// instead of a soft prompt, the progress (answers + cursor) is persisted here:
// the next question can only be handed out after the previous answer is
// recorded, so the server — not the model — gates the cadence.
// ---------------------------------------------------------------------------

/** A single answer captured during the interview. */
export interface InterviewAnswer {
  /** Stable question id from the guide script. */
  questionId: string;
  /** Section this answer feeds. */
  seccion: keyof ManifestoSections;
  /** The user's answer (free text). */
  respuesta: string;
}

/** The persisted interview progress for a user. */
export interface InterviewState {
  answers: InterviewAnswer[];
  /** Number of answers recorded = index of the next unanswered question. */
  cursor: number;
  updatedAt: string;
}

const SELECT_SQL = `SELECT answers, cursor, updated_at FROM manifesto_interview
WHERE user_id = $1 AND name = $2`;

// Append the new answer (a one-element json array) to the existing array and
// recompute the cursor from the resulting length. Upsert keeps it idempotent
// per (user, name).
const RECORD_SQL = `INSERT INTO manifesto_interview (user_id, name, answers, cursor)
VALUES ($1, $2, $3::jsonb, jsonb_array_length($3::jsonb))
ON CONFLICT (user_id, name) DO UPDATE
  SET answers = manifesto_interview.answers || EXCLUDED.answers,
      cursor  = jsonb_array_length(manifesto_interview.answers || EXCLUDED.answers),
      updated_at = now()
RETURNING answers, cursor, updated_at`;

const DELETE_SQL = `DELETE FROM manifesto_interview WHERE user_id = $1 AND name = $2`;

/** jsonb comes back as an array, but tolerate a json string too. */
function parseAnswers(raw: unknown): InterviewAnswer[] {
  const arr = typeof raw === 'string' ? JSON.parse(raw) : (raw ?? []);
  return Array.isArray(arr) ? (arr as InterviewAnswer[]) : [];
}

function mapState(row: Record<string, unknown>): InterviewState {
  return {
    answers: parseAnswers(row.answers),
    cursor: Number(row.cursor),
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

/** Record one answer (append + advance the cursor) and return the new state. */
export async function recordInterviewAnswer(
  exec: QueryExecutor,
  userId: string,
  answer: InterviewAnswer,
  name = 'default',
): Promise<InterviewState> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(RECORD_SQL, [userId, name, JSON.stringify([answer])]);
  return mapState(rows[0]);
}

/** Clear the interview (e.g. after the manifesto is saved). */
export async function resetInterview(exec: QueryExecutor, userId: string, name = 'default'): Promise<void> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  await exec(DELETE_SQL, [userId, name]);
}
