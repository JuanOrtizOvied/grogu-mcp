import type { QueryExecutor } from './pool.js';

/**
 * One investor row for the admin console: the MCP user joined to its registered
 * identity (access_tokens), if any. An investor is a `users` row (keyed by the
 * same tok_<hash> subject the token derives). The LEFT JOIN keeps users that
 * predate the allowlist (or the test token) visible even without a token row.
 */
export interface InvestorSummary {
  userId: string;
  oauth_sub: string;
  email: string | null; // email the MCP recorded (users table)
  display_name: string | null;
  created_at: string;
  // Identity from the admin-issued token (null when the user is not registered):
  nombre: string | null;
  apellidos: string | null;
  tokenEmail: string | null;
  empresa: string | null;
  notas: string | null;
  activo: boolean | null; // null = no registered token; true/false = token state
}

const COLS = `u.id, u.oauth_sub, u.email, u.display_name, u.created_at,
       a.nombre, a.apellidos, a.email AS token_email, a.empresa, a.notas, a.activo
FROM users u
LEFT JOIN access_tokens a ON a.subject = u.oauth_sub`;

function toSummary(r: Record<string, unknown>): InvestorSummary {
  return {
    userId: String(r.id),
    oauth_sub: String(r.oauth_sub),
    email: r.email == null ? null : String(r.email),
    display_name: r.display_name == null ? null : String(r.display_name),
    created_at: String(r.created_at ?? ''),
    nombre: r.nombre == null ? null : String(r.nombre),
    apellidos: r.apellidos == null ? null : String(r.apellidos),
    tokenEmail: r.token_email == null ? null : String(r.token_email),
    empresa: r.empresa == null ? null : String(r.empresa),
    notas: r.notas == null ? null : String(r.notas),
    activo: r.activo == null ? null : r.activo === true,
  };
}

export async function listInvestors(exec: QueryExecutor): Promise<InvestorSummary[]> {
  const { rows } = await exec(`SELECT ${COLS} ORDER BY u.created_at DESC`, []);
  return rows.map(toSummary);
}

/** One investor by users.id (with registered identity if any), or null. */
export async function getInvestor(
  exec: QueryExecutor,
  userId: string,
): Promise<InvestorSummary | null> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(`SELECT ${COLS} WHERE u.id = $1`, [userId]);
  return rows[0] ? toSummary(rows[0]) : null;
}
