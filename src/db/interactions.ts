import type { QueryExecutor } from './pool.js';

const SECRET_KEY = /password|contraseña|token|secret|api[_-]?key|authorization/i;
const REDACTED = '[redacted]';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

// Confidential: portfolio amounts must never be logged. Strip `a`/`monto` from
// every position in a `posiciones` array (see no-store-montos feature).
const AMOUNT_KEY = /^(a|monto)$/;

function stripAmounts(posiciones: unknown[]): unknown[] {
  return posiciones.map((p) => {
    if (!isPlainObject(p)) return p;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p)) {
      if (!AMOUNT_KEY.test(k)) out[k] = v;
    }
    return out;
  });
}

function redactLevel(obj: Record<string, unknown>, recurse: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_KEY.test(k)) out[k] = REDACTED;
    else if (k === 'posiciones' && Array.isArray(v)) out[k] = stripAmounts(v);
    else if (recurse && isPlainObject(v)) out[k] = redactLevel(v, false);
    else out[k] = v;
  }
  return out;
}

/**
 * Redact secret-looking keys at the top level and one nested level; strip
 * confidential amounts from any `posiciones` array; other values pass through.
 */
export function sanitizeArgs(args: unknown): unknown {
  return isPlainObject(args) ? redactLevel(args, true) : args;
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
