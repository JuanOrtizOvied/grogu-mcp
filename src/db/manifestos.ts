import type { QueryExecutor } from './pool.js';

export interface Manifesto {
  titulo?: string | null;
  contenido: string;
  metadata?: unknown;
}

const DEFAULT_TITLE = 'Mi Filosofía de Inversión';

const UPSERT_MANIFESTO_SQL = `INSERT INTO manifestos (user_id, name, titulo, contenido, metadata)
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (user_id, name) DO UPDATE
  SET titulo = EXCLUDED.titulo,
      contenido = EXCLUDED.contenido,
      metadata = EXCLUDED.metadata,
      version = manifestos.version + 1,
      updated_at = now()
RETURNING id, version`;

const SELECT_MANIFESTO_SQL = `SELECT titulo, contenido, version, updated_at FROM manifestos
WHERE user_id = $1 AND name = $2`;

/** Save (create or replace) the user's named manifesto; version bumps on each save. */
export async function saveManifesto(
  exec: QueryExecutor,
  userId: string,
  m: Manifesto,
  name = 'default',
): Promise<{ manifestoId: string; version: number }> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  if (!m.contenido?.trim()) throw new Error('contenido es obligatorio');

  const { rows } = await exec(UPSERT_MANIFESTO_SQL, [
    userId,
    name,
    m.titulo?.trim() || DEFAULT_TITLE,
    m.contenido,
    m.metadata == null ? null : JSON.stringify(m.metadata),
  ]);
  return { manifestoId: rows[0].id, version: rows[0].version };
}

/** Read the user's named manifesto, or null when none exists. */
export async function getManifesto(
  exec: QueryExecutor,
  userId: string,
  name = 'default',
): Promise<{ titulo: string; contenido: string; version: number; updatedAt: string } | null> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');

  const { rows } = await exec(SELECT_MANIFESTO_SQL, [userId, name]);
  if (rows.length === 0) return null;
  return {
    titulo: rows[0].titulo,
    contenido: rows[0].contenido,
    version: rows[0].version,
    updatedAt: rows[0].updated_at,
  };
}
