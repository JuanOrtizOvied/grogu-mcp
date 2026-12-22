import { randomUUID } from 'node:crypto';
import type { QueryExecutor } from './pool.js';

// ---------------------------------------------------------------------------
// Admin reset: the person starts over, and nothing is deleted. What they had is
// renamed from 'default' (the only name the MCP tools read) to a unique archive
// name, so it stays complete, inactive, and readable from the admin.
// ---------------------------------------------------------------------------

export const TIPOS_ARCHIVO = ['portafolio', 'filosofia'] as const;
export type TipoArchivo = (typeof TIPOS_ARCHIVO)[number];

export interface Archivo {
  id: string;
  tipo: TipoArchivo;
  name: string;
  createdAt: string;
}

// The answer to "do you want to share your portfolio?" stops applying in both cases.
// `manifestos` (legacy) must move too: the schema seeds manifesto_versions from it on
// every migration, which would bring an old manifesto back.
const TABLAS: Record<TipoArchivo, readonly string[]> = {
  portafolio: ['portfolios', 'portfolio_versions', 'manifesto_portfolio_choices'],
  filosofia: ['manifestos', 'manifesto_versions', 'manifesto_turns', 'manifesto_topics', 'manifesto_portfolio_choices'],
};

/** One statement, so it is all or nothing. Records the archive only when something moved. */
function sqlArchivar(tipo: TipoArchivo): string {
  const ctes = TABLAS[tipo].map(
    (t, i) => `m${i} AS (UPDATE ${t} SET name = $2 WHERE user_id = $1 AND name = 'default' RETURNING 1)`,
  );
  const algo = TABLAS[tipo].map((_, i) => `EXISTS (SELECT 1 FROM m${i})`).join(' OR ');
  return `WITH ${ctes.join(',\n')}
INSERT INTO archivos (user_id, name, tipo) SELECT $1::uuid, $2::text, $3::text WHERE ${algo} RETURNING id`;
}

/** Make the person's current portfolio or philosophy inactive. False when there was nothing. */
export async function archivar(exec: QueryExecutor, userId: string, tipo: TipoArchivo): Promise<boolean> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(sqlArchivar(tipo), [userId, `archivo-${randomUUID()}`, tipo]);
  return rows.length > 0;
}

/** What was reset for one person, newest first. */
export async function listarArchivos(exec: QueryExecutor, userId: string): Promise<Archivo[]> {
  const { rows } = await exec('SELECT id, tipo, name, created_at FROM archivos WHERE user_id = $1 ORDER BY id DESC', [userId]);
  return rows.map((r) => ({ id: String(r.id), tipo: r.tipo, name: r.name, createdAt: String(r.created_at ?? '') }));
}
