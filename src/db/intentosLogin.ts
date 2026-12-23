import type { QueryExecutor } from './pool.js';

// ---------------------------------------------------------------------------
// Login throttling state (table `intentos_login`). One row per key (ip|usuario)
// counts failed attempts inside a sliding window. The login path reads the state
// to apply a temporary backoff, records a failure on bad credentials, and clears
// the row on a successful login. Amounts/identity never appear here.
// ---------------------------------------------------------------------------

export interface EstadoIntentos {
  intentos: number;
  ventanaInicio: string;
}

function mapRow(row: { intentos: number; ventana_inicio: string | Date }): EstadoIntentos {
  return { intentos: Number(row.intentos), ventanaInicio: new Date(row.ventana_inicio).toISOString() };
}

/**
 * Record a failed attempt for `clave` and return the state after recording.
 * Atomic upsert: if the stored window is older than `ventanaMs` the counter
 * resets to 1 and the window restarts; otherwise it increments. One statement,
 * so concurrent failures cannot lose a count.
 */
export async function registrarFalloLogin(exec: QueryExecutor, clave: string, ventanaMs: number): Promise<EstadoIntentos> {
  const { rows } = await exec(
    `INSERT INTO intentos_login (clave, intentos, ventana_inicio, actualizado)
     VALUES ($1, 1, now(), now())
     ON CONFLICT (clave) DO UPDATE SET
       intentos = CASE WHEN intentos_login.ventana_inicio < now() - (interval '1 millisecond' * $2)
                       THEN 1 ELSE intentos_login.intentos + 1 END,
       ventana_inicio = CASE WHEN intentos_login.ventana_inicio < now() - (interval '1 millisecond' * $2)
                             THEN now() ELSE intentos_login.ventana_inicio END,
       actualizado = now()
     RETURNING intentos, ventana_inicio`,
    [clave, ventanaMs],
  );
  return mapRow(rows[0]);
}

/** Current throttling state for a key, or null when there is none. */
export async function estadoIntentosLogin(exec: QueryExecutor, clave: string): Promise<EstadoIntentos | null> {
  if (!clave?.trim()) return null;
  const { rows } = await exec('SELECT intentos, ventana_inicio FROM intentos_login WHERE clave = $1', [clave]);
  return rows[0] ? mapRow(rows[0]) : null;
}

/** Clear the throttling state for a key (on a successful login). Idempotent. */
export async function limpiarIntentosLogin(exec: QueryExecutor, clave: string): Promise<void> {
  if (!clave?.trim()) return;
  await exec('DELETE FROM intentos_login WHERE clave = $1', [clave]);
}
