import pg from 'pg';
import type { Pool } from 'pg';
const { Pool: PgPool } = pg;
import type { QueryExecutor } from './pool.js';

let pool: Pool | undefined;

/** Lazily create the canon (wan-kenobi-backend) pool; throws only when called without config. */
export function getCanonPool(): Pool {
  const url = process.env.WAN_KENOBI_DATABASE_URL;
  if (!url) throw new Error('WAN_KENOBI_DATABASE_URL no está configurada');
  if (!pool) pool = new PgPool({ connectionString: url });
  return pool;
}

export const canonExecutor: QueryExecutor = (sql, params) => getCanonPool().query(sql, params);
