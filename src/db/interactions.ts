import type { QueryExecutor } from './pool.js';
import { redactarPosicion, redactarMontos } from '../domain/montos.js';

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
 * free text; other values pass through.
 */
export function sanitizeArgs(args: unknown): unknown {
  return isPlainObject(args) ? redactLevel(args, true) : args;
}

export interface InteractionRow {
  id: string;
  tool: string;
  args: unknown; // already sanitized at write time (no amounts, no secrets)
  created_at: string;
}

/**
 * Recent tool invocations for one user, newest first (admin console). Args were
 * sanitized at write time, so amounts/secrets are already stripped. This is the
 * record of everything the person did through the MCP, including canon queries.
 */
export async function listInteractionsByUser(
  exec: QueryExecutor,
  userId: string,
  limit = 200,
): Promise<InteractionRow[]> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(
    'SELECT id, tool, args, created_at FROM interactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
    [userId, limit],
  );
  return rows.map((r) => ({
    id: String(r.id),
    tool: String(r.tool),
    args: r.args ?? null,
    created_at: String(r.created_at ?? ''),
  }));
}

/** Record a tool invocation (sanitized args only, never the chat). */
export async function logInteraction(
  exec: QueryExecutor,
  input: { userId: string | null; tool: string; args?: unknown },
): Promise<void> {
  if (!input.tool?.trim()) throw new Error('tool es obligatorio');
  await exec('INSERT INTO interactions (user_id, tool, args) VALUES ($1, $2, $3)', [
    input.userId,
    input.tool,
    JSON.stringify(sanitizeArgs(input.args ?? null)),
  ]);
}
