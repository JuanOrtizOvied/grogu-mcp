import type { QueryExecutor } from './pool.js';

// ---------------------------------------------------------------------------
// Login throttling state (table `intentos_login`). One row per key (ip|usuario)
// counts the attempts of the current window. Each attempt is counted BEFORE the
// credentials are checked, so concurrent requests cannot slip past the limit; a
// successful login clears the row. Rows of finished windows are purged as new
// keys arrive, so the table does not grow without bound.
// ---------------------------------------------------------------------------

export interface EstadoIntentos {
  intentos: number;
  ventanaInicio: string;
}

function mapRow(row: { intentos: number; ventana_inicio: string | Date }): EstadoIntentos {
  return { intentos: Number(row.intentos), ventanaInicio: new Date(row.ventana_inicio).toISOString() };
}

/**
 * Count an attempt for `clave` and return the state including it. Atomic upsert:
 * if the stored window is older than `ventanaMs` the count restarts at 1. One
 * statement, so every concurrent attempt gets its own number.
 */
export async function registrarIntentoLogin(exec: QueryExecutor, clave: string, ventanaMs: number): Promise<EstadoIntentos> {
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

/** Clear the throttling state for a key (on a successful login). Idempotent. */
export async function limpiarIntentosLogin(exec: QueryExecutor, clave: string): Promise<void> {
  if (!clave?.trim()) return;
  await exec('DELETE FROM intentos_login WHERE clave = $1', [clave]);
}

/** Delete a bounded batch of rows whose window is over. Skips rows in use by others. */
export async function purgarIntentosLogin(exec: QueryExecutor, ventanaMs: number): Promise<void> {
  await exec(
    `DELETE FROM intentos_login WHERE clave IN (
       SELECT clave FROM intentos_login
       WHERE actualizado < now() - (interval '1 millisecond' * $1)
       LIMIT 100 FOR UPDATE SKIP LOCKED
     )`,
    [ventanaMs],
  );
}
