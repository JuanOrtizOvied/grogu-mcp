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

/** A per-request executor plus a close() that ends its pool (used by the Cloudflare Worker). */
export interface ExecutorHandle {
  executor: QueryExecutor;
  close: () => Promise<void>;
}

interface MakeExecutorOpts {
  /** Max connections the pool opens per Worker request. Defaults to 5. */
  max?: number;
  /** Injectable pool constructor for tests; defaults to a real pg.Pool. */
  poolFactory?: (connectionString: string, max: number) => Pool;
}

/**
 * Build a Postgres executor from an explicit connection string (e.g. a Hyperdrive
 * binding's connectionString inside a Worker). The caller owns the lifecycle and
 * must `close()` the pool when the request ends (e.g. ctx.waitUntil(close())).
 */
export function makeExecutor(connectionString: string, opts: MakeExecutorOpts = {}): ExecutorHandle {
  const max = opts.max ?? 5;
  const p = opts.poolFactory
    ? opts.poolFactory(connectionString, max)
    : new PgPool({ connectionString, max });
  return {
    executor: (sql, params) => p.query(sql, params),
    close: () => p.end(),
  };
}
