import type { QueryExecutor } from './pool.js';

// ---------------------------------------------------------------------------
// Versioned, structured manifesto (append-only history).
// ---------------------------------------------------------------------------

const DEFAULT_TITLE = 'Mi Filosofía de Inversión';

/** The manifesto's fixed 5 sections. */
export interface ManifestoSections {
  filosofia: string;
  digo_vs_tengo: string;
  me_formo: string;
  principios: string;
  puntos_ciegos: string;
}

/** Section keys in canonical order. */
export const MANIFESTO_SECTION_KEYS: (keyof ManifestoSections)[] = [
  'filosofia',
  'digo_vs_tengo',
  'me_formo',
  'principios',
  'puntos_ciegos',
];

export interface ManifestoVersionInput {
  titulo?: string | null;
  secciones: ManifestoSections;
}

export interface ManifestoSnapshot {
  titulo: string;
  secciones: ManifestoSections;
  version: number;
  createdAt: string;
  /** Portfolio version in force when it was saved; absent when there was none. */
  portfolioVersion?: number;
}

export interface ManifestoVersionSummary {
  version: number;
  titulo: string;
  createdAt: string;
}

const NEXT_VERSION_EXPR =
  'COALESCE((SELECT MAX(version) FROM manifesto_versions WHERE user_id = $1 AND name = $2), 0) + 1';

// Traceability: which answers were in force, and which portfolio version, when this was saved.
const TRACE_EXPR = `jsonb_build_object(
  'turn_ids', COALESCE((SELECT jsonb_agg(t.id ORDER BY t.id) FROM manifesto_turns t
    WHERE t.user_id = $1 AND t.name = $2 AND t.estado = 'respondida'
      AND NOT EXISTS (SELECT 1 FROM manifesto_turns c WHERE c.reemplaza_a = t.id)), '[]'::jsonb),
  'portfolio_version', (SELECT MAX(version) FROM portfolio_versions WHERE user_id = $1 AND name = $2))`;

const INSERT_VERSION_SQL = `INSERT INTO manifesto_versions (user_id, name, titulo, secciones, version, metadata)
VALUES ($1, $2, $3, $4, ${NEXT_VERSION_EXPR}, ${TRACE_EXPR})
RETURNING id, version`;

const SELECT_LATEST_SQL = `SELECT titulo, secciones, version, created_at,
  (metadata->>'portfolio_version')::int AS portfolio_version
FROM manifesto_versions
WHERE user_id = $1 AND name = $2
ORDER BY version DESC
LIMIT 1`;

const LIST_VERSIONS_SQL = `SELECT version, titulo, created_at FROM manifesto_versions
WHERE user_id = $1 AND name = $2
ORDER BY version DESC`;

const SELECT_VERSION_SQL = `SELECT titulo, secciones, version, created_at FROM manifesto_versions
WHERE user_id = $1 AND name = $2 AND version = $3`;

const RESTORE_VERSION_SQL = `INSERT INTO manifesto_versions (user_id, name, titulo, secciones, version, metadata)
SELECT user_id, name, titulo, secciones, ${NEXT_VERSION_EXPR},
  COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('restored_from', version)
FROM manifesto_versions
WHERE user_id = $1 AND name = $2 AND version = $3
RETURNING version`;

/** jsonb comes back as an object, but tolerate a json string too. */
function parseSections(raw: unknown): ManifestoSections {
  const obj = (typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {})) as Record<string, unknown>;
  const out = {} as ManifestoSections;
  for (const k of MANIFESTO_SECTION_KEYS) out[k] = typeof obj[k] === 'string' ? (obj[k] as string) : '';
  return out;
}

function assertCompleteSections(s: ManifestoSections | undefined): void {
  for (const k of MANIFESTO_SECTION_KEYS) {
    if (typeof s?.[k] !== 'string') throw new Error(`secciones: falta la sección "${k}"`);
  }
}

/**
 * Build the full 5 sections from a partial update: sections not sent keep the
 * exact text of the previous version. The first version needs all of them.
 */
export function completarSecciones(
  cambios: Partial<ManifestoSections>,
  previo: ManifestoSnapshot | null,
): ManifestoSections {
  const enviadas = MANIFESTO_SECTION_KEYS.filter((k) => typeof cambios[k] === 'string');
  if (enviadas.length === 0) throw new Error('Envía al menos una sección.');
  const faltantes = MANIFESTO_SECTION_KEYS.filter((k) => !enviadas.includes(k));
  if (!previo && faltantes.length > 0) {
    throw new Error(`La primera versión necesita las 5 secciones. Faltan: ${faltantes.join(', ')}.`);
  }
  const out = {} as ManifestoSections;
  for (const k of MANIFESTO_SECTION_KEYS) out[k] = cambios[k] ?? previo!.secciones[k];
  return out;
}

function mapSnapshot(row: Record<string, unknown>): ManifestoSnapshot {
  return {
    titulo: row.titulo as string,
    secciones: parseSections(row.secciones),
    version: row.version as number,
    createdAt: row.created_at as string,
    ...(typeof row.portfolio_version === 'number' ? { portfolioVersion: row.portfolio_version } : {}),
  };
}

/** Save a new immutable version (append-only); the version number auto-increments. */
export async function saveManifestoVersion(
  exec: QueryExecutor,
  userId: string,
  input: ManifestoVersionInput,
  name = 'default',
): Promise<{ manifestoId: string; version: number }> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  assertCompleteSections(input?.secciones);

  const { rows } = await exec(INSERT_VERSION_SQL, [
    userId,
    name,
    input.titulo?.trim() || DEFAULT_TITLE,
    JSON.stringify(input.secciones),
  ]);
  return { manifestoId: rows[0].id, version: rows[0].version };
}

/** Read the latest version of the user's manifesto, or null when none exists. */
export async function getLatestManifesto(
  exec: QueryExecutor,
  userId: string,
  name = 'default',
): Promise<ManifestoSnapshot | null> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(SELECT_LATEST_SQL, [userId, name]);
  if (rows.length === 0) return null;
  return mapSnapshot(rows[0]);
}

/** List all versions (newest first) with lightweight metadata. */
export async function listManifestoVersions(
  exec: QueryExecutor,
  userId: string,
  name = 'default',
): Promise<ManifestoVersionSummary[]> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(LIST_VERSIONS_SQL, [userId, name]);
  return rows.map((r) => ({ version: r.version, titulo: r.titulo, createdAt: r.created_at }));
}

/** Read one specific version, or null when it does not exist. */
export async function getManifestoVersion(
  exec: QueryExecutor,
  userId: string,
  name: string,
  version: number,
): Promise<ManifestoSnapshot | null> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(SELECT_VERSION_SQL, [userId, name, version]);
  if (rows.length === 0) return null;
  return mapSnapshot(rows[0]);
}

/** Restore a past version by appending a new version that copies its content. */
export async function restoreManifestoVersion(
  exec: QueryExecutor,
  userId: string,
  name: string,
  version: number,
): Promise<{ version: number }> {
  if (!userId?.trim()) throw new Error('userId es obligatorio');
  const { rows } = await exec(RESTORE_VERSION_SQL, [userId, name, version]);
  if (rows.length === 0) throw new Error(`La versión ${version} no existe`);
  return { version: rows[0].version };
}
