import type { QueryExecutor } from './pool.js';
import { redactarEtiqueta, redactarPosicion, redactarMontos } from '../domain/montos.js';
import {
  HERRAMIENTAS_POR_TEMA,
  temaDeHerramienta,
  type TemaInteraccion,
} from '../domain/interacciones.js';

const SECRET_KEY = /password|contraseña|token|secret|api[_-]?key|authorization/i;
const REDACTED = '[redacted]';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

// Confidential: portfolio amounts must never be logged. Strip `a`/`monto` from
// every position in a `posiciones` array, and amounts written in its description.
const AMOUNT_KEY = /^(a|monto)$/;

function stripAmounts(posiciones: unknown[]): unknown[] {
  return posiciones.map((p) => {
    if (!isPlainObject(p)) return p;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p)) {
      if (!AMOUNT_KEY.test(k)) out[k] = v;
    }
    return redactarPosicion(out);
  });
}

// Free text written by (or about) the person: amounts can appear inside the prose.
const FREE_TEXT_KEY = /^(titulo|respuesta|siguiente_pregunta|temas|secciones)$/;

function redactFreeText(v: unknown): unknown {
  if (typeof v === 'string') return redactarMontos(v);
  if (Array.isArray(v)) return v.map(redactFreeText);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactFreeText(x)]));
  return v;
}

function redactLevel(obj: Record<string, unknown>, recurse: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_KEY.test(k)) out[k] = REDACTED;
    else if (k === 'posiciones' && Array.isArray(v)) out[k] = stripAmounts(v);
    else if (FREE_TEXT_KEY.test(k)) out[k] = redactFreeText(v);
    else if (recurse && isPlainObject(v)) out[k] = redactLevel(v, false);
    else out[k] = v;
  }
  return out;
}

/**
 * Redact secret-looking keys at the top level and one nested level; strip
 * confidential amounts from any `posiciones` array and from conversation/manifesto
 * free text; other values pass through. `consulta` is prose in a canon question, but
 * a product name in any other tool, where bare figures ("Fondo 500000") must stay.
 */
export function sanitizeArgs(args: unknown, tool = ''): unknown {
  if (!isPlainObject(args)) return args;
  const out = redactLevel(args, true);
  if (typeof out.consulta === 'string') {
    out.consulta = temaDeHerramienta(tool) === 'canon' ? redactarMontos(out.consulta) : redactarEtiqueta(out.consulta);
  }
  return out;
}

export interface InteractionRow {
  id: string;
  tool: string;
  args: unknown; // sanitized (no amounts, no secrets)
  /** What the tool returned, for the tools that keep it (canon). null when not recorded. */
  resultado: unknown;
  created_at: string;
}

export interface ListInteractionsOpts {
  tema?: TemaInteraccion;
  limit?: number;
  offset?: number;
}

const CON_TEMA = Object.values(HERRAMIENTAS_POR_TEMA).flat();

/**
 * Tool invocations for one user, newest first (admin console). Sanitized again on
 * read: rows logged before a filter existed may still carry amounts. This is the
 * record of everything the person did through the MCP, including canon queries.
 */
export async function listInteractionsByUser(
  exec: QueryExecutor,
  userId: string,
  { tema, limit = 50, offset = 0 }: ListInteractionsOpts = {},
): Promise<InteractionRow[]> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const params: unknown[] = [userId, limit, offset];
  let filtro = '';
  if (tema) {
    filtro = tema === 'otros' ? ' AND tool <> ALL($4)' : ' AND tool = ANY($4)';
    params.push(tema === 'otros' ? CON_TEMA : HERRAMIENTAS_POR_TEMA[tema]);
  }
  const { rows } = await exec(
    `SELECT id, tool, args, resultado, created_at FROM interactions WHERE user_id = $1${filtro}
     ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
    params,
  );
  return rows.map((r) => ({
    id: String(r.id),
    tool: String(r.tool),
    args: sanitizeArgs(r.args ?? null, String(r.tool)),
    resultado: r.resultado ?? null,
    created_at: String(r.created_at ?? ''),
  }));
}

export type ConteoInteracciones = Record<TemaInteraccion, number>;

/** How many tool calls one user has in each topic. */
export async function countInteractionsByTema(exec: QueryExecutor, userId: string): Promise<ConteoInteracciones> {
  const { rows } = await exec('SELECT tool, count(*) AS n FROM interactions WHERE user_id = $1 GROUP BY tool', [userId]);
  const conteo: ConteoInteracciones = { portafolio: 0, canon: 0, manifiesto: 0, otros: 0 };
  for (const r of rows) conteo[temaDeHerramienta(String(r.tool))] += Number(r.n);
  return conteo;
}

/** Record a tool invocation (sanitized args only, never the chat). Returns the new row id. */
export async function logInteraction(
  exec: QueryExecutor,
  input: { userId: string | null; tool: string; args?: unknown },
): Promise<string | null> {
  if (!input.tool?.trim()) throw new Error('tool es obligatorio');
  const { rows } = await exec('INSERT INTO interactions (user_id, tool, args) VALUES ($1, $2, $3) RETURNING id', [
    input.userId,
    input.tool,
    JSON.stringify(sanitizeArgs(input.args ?? null, input.tool)),
  ]);
  return rows[0]?.id === undefined ? null : String(rows[0].id);
}

/** Attach what the tool returned to an already logged call. */
export async function saveInteractionResult(exec: QueryExecutor, id: string, resultado: unknown): Promise<void> {
  await exec('UPDATE interactions SET resultado = $2::jsonb WHERE id = $1', [id, JSON.stringify(resultado)]);
}
