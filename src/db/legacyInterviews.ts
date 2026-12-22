import type { QueryExecutor } from './pool.js';
import { redactarMontos } from '../domain/montos.js';

// ---------------------------------------------------------------------------
// Bring earlier interviews into manifesto_turns. Two sources:
//  - manifesto_interview: interviews in progress (imported by migrate-grogu).
//  - interactions: interviews the old app deleted on save; rebuilt from the log
//    (recover:entrevistas, run by hand after a dry run).
// Sources are only read. `origen_ref` makes every run after the first a no-op.
// ---------------------------------------------------------------------------

const INSERT_SQL = `INSERT INTO manifesto_turns
  (user_id, name, pregunta, respuesta, estado, origen, origen_ref, created_at, answered_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, CASE WHEN $5 = 'respondida' THEN $8::timestamptz END)
ON CONFLICT DO NOTHING
RETURNING id`;

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? redactarMontos(v.trim()) : null);
const json = (v: unknown): any => (typeof v === 'string' ? JSON.parse(v) : v);

/** Copy interviews in progress. Returns how many turns were added. */
export async function importLegacyInterviews(exec: QueryExecutor): Promise<number> {
  // An interview older than a philosophy reset must not come back to life.
  const { rows } = await exec(
    `SELECT user_id, name, answers, pending, updated_at FROM manifesto_interview i
     WHERE NOT EXISTS (SELECT 1 FROM archivos a
       WHERE a.user_id = i.user_id AND a.tipo = 'filosofia' AND a.created_at > i.updated_at)`,
    [],
  );
  let added = 0;
  for (const r of rows) {
    const ref = `interview:${r.user_id}:${r.name}`;
    const insert = async (pregunta: string | null, respuesta: string | null, estado: string, suffix: string) => {
      const res = await exec(INSERT_SQL, [
        r.user_id, r.name, pregunta, respuesta, estado, 'entrevista_previa', `${ref}:${suffix}`, r.updated_at,
      ]);
      added += res.rows.length;
    };
    const answers: any[] = json(r.answers) ?? [];
    for (const [i, a] of answers.entries()) {
      const respuesta = texto(a?.respuesta);
      if (respuesta) await insert(texto(a?.pregunta), respuesta, 'respondida', String(i));
    }
    const pregunta = texto(json(r.pending)?.pregunta);
    if (pregunta) await insert(pregunta, null, 'pendiente', 'pendiente');
  }
  return added;
}

export interface LogRow {
  id: string;
  user_id: string;
  tool: string;
  args: unknown;
  created_at: string;
}

export interface TurnoRecuperado {
  userId: string;
  pregunta: string;
  respuesta: string;
  ref: string;
  createdAt: string;
}

/** The first version asked these, in this order; the log only kept the answers. */
const GUION_ORIGINAL = [
  'Para empezar: si tuvieras que resumir tu filosofía de inversión en una sola frase, ¿cuál sería?',
  '¿Cómo describirías el portafolio que crees tener —su estrategia, en qué se apoya? Después lo contrastamos con lo que muestran tus cifras reales.',
  '¿Hubo alguna experiencia que te marcara como inversionista? Una crisis, una pérdida, un acierto grande, o algo que viste en tu familia o en un negocio.',
  '¿Quién influyó en tu forma de pensar sobre el dinero? Puede ser una persona, un mentor, un autor o una escuela de pensamiento.',
  '¿Qué reglas sigues hoy, aunque no estén escritas? Por ejemplo: "no invierto en lo que no entiendo", "siempre co-invierto con gente que conozco" o "mantengo X meses de liquidez".',
  '¿Hay algo que nunca harías? ¿Y alguna regla nueva que te gustaría adoptar viendo tus concentraciones —un tope por país, por activo ilíquido o por una sola oportunidad?',
  '¿Qué te quita el sueño del portafolio, o qué escenario te preocuparía? Una crisis local, necesitar liquidez de golpe, la sucesión…',
  '¿Qué preguntas sobre tu estrategia todavía no tienes resueltas?',
];

interface Sesion {
  turnos: TurnoRecuperado[];
  pendiente: string | null;
  /** Position in the fixed script; null outside of it. */
  guion: number | null;
}

/**
 * Replay the old interview over the log, oldest first. Only interviews closed by a
 * save are returned: the ones still open were never deleted.
 */
export function reconstruirDesdeLog(rows: LogRow[]): TurnoRecuperado[] {
  const abiertas = new Map<string, Sesion>();
  const cerradas: TurnoRecuperado[] = [];
  for (const row of rows) {
    const s = abiertas.get(row.user_id) ?? { turnos: [], pendiente: null, guion: null };
    if (row.tool === 'guardar_manifiesto') {
      cerradas.push(...s.turnos);
      abiertas.delete(row.user_id);
      continue;
    }
    abiertas.set(row.user_id, s);
    const args = (json(row.args) ?? {}) as Record<string, unknown>;
    const respuesta = texto(args.respuesta);
    const siguiente = texto(args.siguiente_pregunta);

    // An argument-less first call is how the fixed-script version started.
    if (!respuesta && !siguiente) {
      if (s.turnos.length === 0 && !s.pendiente) s.guion = 0;
      continue;
    }
    const pregunta = s.pendiente ?? (s.guion === null ? null : (GUION_ORIGINAL[s.guion] ?? null));
    // The old gate rejected the whole call in these cases, saving nothing.
    if (respuesta && !pregunta) continue;
    if (siguiente && ((s.pendiente && !respuesta) || typeof args.seccion !== 'string')) continue;

    if (respuesta && pregunta) {
      s.turnos.push({ userId: row.user_id, pregunta, respuesta, ref: `log:${row.id}`, createdAt: row.created_at });
      if (!s.pendiente && s.guion !== null) s.guion += 1;
      s.pendiente = null;
    }
    if (siguiente) {
      s.pendiente = siguiente;
      s.guion = null;
    }
  }
  return cerradas;
}

const SELECT_LOG_SQL = `SELECT id, user_id, tool, args, created_at FROM interactions
WHERE user_id IS NOT NULL AND tool IN ('entrevista_manifiesto', 'guardar_manifiesto') ORDER BY id`;

/** Read the log and rebuild the deleted interviews. */
export async function leerEntrevistasBorradas(exec: QueryExecutor): Promise<TurnoRecuperado[]> {
  const { rows } = await exec(SELECT_LOG_SQL, []);
  return reconstruirDesdeLog(rows.map((r) => ({ ...r, id: String(r.id) })));
}

// A logged save may have failed, leaving that interview in manifesto_interview: migrate-grogu
// already imported it, so the same exchange is not added twice. A turn older than a
// philosophy reset belongs to what was archived then, not to the active conversation.
const INSERT_RECOVERED_SQL = `INSERT INTO manifesto_turns
  (user_id, name, pregunta, respuesta, estado, origen, origen_ref, created_at, answered_at)
SELECT $1::uuid,
  COALESCE((SELECT a.name FROM archivos a
    WHERE a.user_id = $1::uuid AND a.tipo = 'filosofia' AND a.created_at > $5::timestamptz
    ORDER BY a.id LIMIT 1), 'default'),
  $2::text, $3::text, 'respondida', 'log', $4::text, $5::timestamptz, $5::timestamptz
WHERE NOT EXISTS (SELECT 1 FROM manifesto_turns
  WHERE user_id = $1::uuid AND origen = 'entrevista_previa'
    AND respuesta = $3::text AND (pregunta IS NULL OR pregunta = $2::text))
ON CONFLICT DO NOTHING
RETURNING id`;

/** Store recovered turns. Returns how many were new. */
export async function guardarRecuperados(exec: QueryExecutor, turnos: TurnoRecuperado[]): Promise<number> {
  let added = 0;
  for (const t of turnos) {
    const { rows } = await exec(INSERT_RECOVERED_SQL, [t.userId, t.pregunta, t.respuesta, t.ref, t.createdAt]);
    added += rows.length;
  }
  return added;
}
