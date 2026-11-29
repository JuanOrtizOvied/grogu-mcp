import pg from 'pg';
import type { Pool } from 'pg';
const { Pool: PgPool } = pg;

let pool: Pool | undefined;

/** Lazily create the shared pool; throws only when actually called without config. */
export function getPool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está configurada');
  if (!pool) pool = new PgPool({ connectionString: url });
  return pool;
}

export type QueryExecutor = (sql: string, params: unknown[]) => Promise<{ rows: any[] }>;

export const poolExecutor: QueryExecutor = (sql, params) => getPool().query(sql, params);
