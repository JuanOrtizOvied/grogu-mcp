import pg from 'pg';
import type { Pool } from 'pg';
const { Pool: PgPool } = pg;
import type { QueryExecutor } from './pool.js';

let pool: Pool | undefined;

/** Lazily create the grogu app pool (users, portfolios, interactions); throws only when called without config. */
export function getGroguPool(): Pool {
  const url = process.env.GROGU_DATABASE_URL;
  if (!url) throw new Error('GROGU_DATABASE_URL no está configurada');
  if (!pool) pool = new PgPool({ connectionString: url });
  return pool;
}

export const groguExecutor: QueryExecutor = (sql, params) => getGroguPool().query(sql, params);
