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

// ---------------------------------------------------------------------------
// Versioned, structured manifesto (append-only history).
// ---------------------------------------------------------------------------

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
}

export interface ManifestoVersionSummary {
  version: number;
  titulo: string;
  createdAt: string;
}

const NEXT_VERSION_EXPR =
  'COALESCE((SELECT MAX(version) FROM manifesto_versions WHERE user_id = $1 AND name = $2), 0) + 1';

const INSERT_VERSION_SQL = `INSERT INTO manifesto_versions (user_id, name, titulo, secciones, version)
VALUES ($1, $2, $3, $4, ${NEXT_VERSION_EXPR})
RETURNING id, version`;

const SELECT_LATEST_SQL = `SELECT titulo, secciones, version, created_at FROM manifesto_versions
WHERE user_id = $1 AND name = $2
ORDER BY version DESC
LIMIT 1`;

const LIST_VERSIONS_SQL = `SELECT version, titulo, created_at FROM manifesto_versions
WHERE user_id = $1 AND name = $2
ORDER BY version DESC`;

const SELECT_VERSION_SQL = `SELECT titulo, secciones, version, created_at FROM manifesto_versions
WHERE user_id = $1 AND name = $2 AND version = $3`;

const RESTORE_VERSION_SQL = `INSERT INTO manifesto_versions (user_id, name, titulo, secciones, version)
SELECT user_id, name, titulo, secciones, ${NEXT_VERSION_EXPR}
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

function mapSnapshot(row: Record<string, unknown>): ManifestoSnapshot {
  return {
    titulo: row.titulo as string,
    secciones: parseSections(row.secciones),
    version: row.version as number,
    createdAt: row.created_at as string,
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
