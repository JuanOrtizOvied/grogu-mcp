import type { QueryExecutor } from './pool.js';
import { withVersionRetry } from './versionRetry.js';
import type { Conversacion, TurnoPlan } from '../domain/manifiestoConversacion.js';

// ---------------------------------------------------------------------------
// Memory of the open manifesto conversation. Append-only: a correction is a new
// turn pointing to the one it replaces, and a topic change is a new version. The
// only UPDATE closes a question that was still waiting for its answer.
// ---------------------------------------------------------------------------

const SELECT_TURNS_SQL = `SELECT id, pregunta, respuesta, temas, estado, reemplaza_a, created_at
FROM manifesto_turns WHERE user_id = $1 AND name = $2 ORDER BY created_at, id`;

const SELECT_TOPICS_SQL = `SELECT DISTINCT ON (tema) tema, estado, resumen, falta, version
FROM manifesto_topics WHERE user_id = $1 AND name = $2 ORDER BY tema, version DESC`;

const CLOSE_TURN_SQL = `UPDATE manifesto_turns
SET estado = $4, respuesta = $5, temas = $6, answered_at = now()
WHERE id = $3 AND user_id = $1 AND name = $2 AND estado = 'pendiente'
RETURNING id`;

const INSERT_ANSWER_SQL = `INSERT INTO manifesto_turns
  (user_id, name, pregunta, respuesta, temas, estado, reemplaza_a, answered_at)
VALUES ($1, $2, $3, $4, $5, 'respondida', $6, now())`;

const INSERT_TOPIC_SQL = `INSERT INTO manifesto_topics (user_id, name, tema, estado, resumen, falta, version)
VALUES ($1, $2, $3, $4, $5, $6,
  COALESCE((SELECT MAX(version) FROM manifesto_topics WHERE user_id = $1 AND name = $2 AND tema = $3), 0) + 1)`;

const INSERT_QUESTION_SQL = `INSERT INTO manifesto_turns (user_id, name, pregunta, estado)
VALUES ($1, $2, $3, 'pendiente')`;

const SELECT_CHOICE_SQL = `SELECT eleccion FROM manifesto_portfolio_choices
WHERE user_id = $1 AND name = $2 ORDER BY id DESC LIMIT 1`;

const INSERT_CHOICE_SQL = `INSERT INTO manifesto_portfolio_choices (user_id, name, eleccion) VALUES ($1, $2, $3)`;

/** Read the whole conversation: every turn plus the current state of each topic. */
export async function getConversation(
  exec: QueryExecutor,
  userId: string,
  name = 'default',
): Promise<Conversacion> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const turnos = await exec(SELECT_TURNS_SQL, [userId, name]);
  const temas = await exec(SELECT_TOPICS_SQL, [userId, name]);
  const eleccion = await exec(SELECT_CHOICE_SQL, [userId, name]);
  return {
    turnos: turnos.rows.map((r) => ({
      id: String(r.id),
      pregunta: r.pregunta ?? null,
      respuesta: r.respuesta ?? null,
      temas: r.temas ?? [],
      estado: r.estado,
      reemplazaA: r.reemplaza_a == null ? null : String(r.reemplaza_a),
      createdAt: r.created_at,
    })),
    temas: temas.rows.map((r) => ({
      tema: r.tema,
      estado: r.estado,
      resumen: r.resumen,
      falta: r.falta ?? null,
      version: r.version,
    })),
    eleccionPortafolio: eleccion.rows[0]?.eleccion ?? null,
  };
}

/** What the person said IS stored; only a later step (topics or next question) failed. */
export class GuardadoParcialError extends Error {}

/**
 * Apply a validated plan. Order matters: the pending question is closed first
 * (a unique index allows only one), and the answer is stored before anything else
 * so a later failure never loses what the person said.
 */
export async function applyTurnPlan(
  exec: QueryExecutor,
  userId: string,
  plan: TurnoPlan,
  name = 'default',
): Promise<void> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  // A concurrent call may have closed the question first: report it, never pretend it was saved.
  const cerrar = async (id: string, estado: string, respuesta: string | null, temas: string[]) => {
    const { rows } = await exec(CLOSE_TURN_SQL, [userId, name, id, estado, respuesta, temas]);
    if (rows.length === 0) {
      throw new Error('la pregunta ya no estaba pendiente. Llama a contexto_manifiesto y registra este turno de nuevo.');
    }
  };

  if (plan.insertar) {
    const i = plan.insertar;
    await exec(INSERT_ANSWER_SQL, [userId, name, i.pregunta, i.respuesta, i.temas, i.reemplazaA]);
  }
  if (plan.responder) await cerrar(plan.responder.id, 'respondida', plan.responder.respuesta, plan.responder.temas);
  try {
    if (plan.omitir) await cerrar(plan.omitir, 'omitida', null, []);
    for (const t of plan.temas) {
      await withVersionRetry(() =>
        exec(INSERT_TOPIC_SQL, [userId, name, t.tema, t.estado, t.resumen, t.falta]),
      );
    }
    if (plan.portafolio) await exec(INSERT_CHOICE_SQL, [userId, name, plan.portafolio]);
    if (plan.nuevaPregunta) await exec(INSERT_QUESTION_SQL, [userId, name, plan.nuevaPregunta]);
  } catch (e) {
    if (!plan.insertar && !plan.responder) throw e;
    throw new GuardadoParcialError(
      'La respuesta quedó guardada, pero no los temas o la próxima pregunta. ' +
        'No la envíes otra vez: llama a contexto_manifiesto y registra solo lo que falte.',
      { cause: e },
    );
  }
}
